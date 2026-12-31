import type { Express, Request } from "express";
import { z } from "zod";
import {
  changeTimeZoneSchema,
  createExpenseRequestSchema,
  deleteChoreSchema,
  deleteExpenseSchema,
  insertCalendarEventSchema,
  insertChoreSchema,
  insertHouseholdSchema,
  insertMessageSchema,
  insertPushSubscriptionSchema,
  insertRoommateListingSchema,
  MAX_LISTING_PHOTOS,
  moveSchema,
  stopRepeatingSchema,
  updateChoreSchema,
} from "@shared/schema";
import { isPlainlyPrivate } from "./addresses";
import { HttpError } from "./errors";
import { found, homeOnScreen, isAuthenticated, requireHousehold, route } from "./http";
import { aDay, byPerson, limitTo } from "./limits";
import { billAdded, movedOut } from "./news";
import { pushPublicKey, pushToHousehold, pushToUser, testDevice } from "./push";
import { announce, broadcast, disconnectUser } from "./realtime";
import { storage } from "./storage";
import { photosIn, takePhotos } from "./uploads";

const uuid = z.uuid("Not found");
// A form with files can only carry the rest of its fields as text.
const jsonField = z.string().transform((text, ctx) => {
  try {
    return JSON.parse(text);
  } catch {
    ctx.addIssue({ code: "custom", message: "The listing could not be read" });
    return z.NEVER;
  }
});

// What people add stays for good, so nobody may fill the database. That goes for a finished chore too, because the next
// one of its series is added then. Many can share an address, such as a dorm.
const addLimit = [limitTo(2000), limitTo(300, byPerson)];
const homeLimit = limitTo(20); // each one has its own share of what the server sends
const joinLimit = limitTo(20);
const timeZoneLimit = limitTo(10); // moves every chore, event and reminder there is at home
const listingLimit = [limitTo(10), limitTo(20, aDay)]; // each one can bring ten photos into the memory, and then into the database for good
const subscribeLimit = limitTo(60, byPerson); // The app signs up again each time it starts.
const testLimit = limitTo(10, byPerson);

/** What someone said yes to before they leave a home, whichever way. */
const moveFrom = (req: Request) => ({ home: homeOnScreen(req), ...moveSchema.parse(req.body) });

export function registerRoutes(app: Express) {
  // Households
  app.post("/api/households", homeLimit, isAuthenticated, route(async (req, res) => {
    const { household, moved } = await storage.createHousehold(insertHouseholdSchema.parse(req.body), req.user!.id, moveFrom(req));
    movedOut(req.user!.id, moved);
    res.json(household);
  }));

  app.post("/api/households/join", joinLimit, isAuthenticated, route(async (req, res) => {
    const { inviteCode } = z.object({ inviteCode: z.string().trim().min(1, "Invite code is required") }).parse(req.body);
    const { household, moved } = await storage.joinHousehold(inviteCode.toUpperCase(), req.user!.id, moveFrom(req));
    movedOut(req.user!.id, moved);
    announce(household.id, "members");
    res.json(household);
  }));

  app.post("/api/households/leave", isAuthenticated, route(async (req, res) => {
    movedOut(req.user!.id, await storage.leaveHousehold(req.user!.id, moveFrom(req)));
    res.json({ success: true });
  }));

  // The one question that says where they live, so its answer is never held up for being about another home.
  app.get("/api/households/current", isAuthenticated, route(async (req, res) => {
    const { household } = found(await storage.getUserHousehold(req.user!.id), "Household");
    res.json({ ...household, members: await storage.getHouseholdMembers(household.id) });
  }));

  app.patch("/api/households/current", isAuthenticated, route(async (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(1, "Household name is required").max(255) }).parse(req.body);
    const { household } = await requireHousehold(req);
    const renamed = await storage.renameHousehold(household.id, req.user!.id, name);
    announce(household.id, "members");
    res.json(renamed);
  }));

  app.patch("/api/households/current/time-zone", timeZoneLimit, isAuthenticated, route(async (req, res) => {
    const { timeZone } = changeTimeZoneSchema.parse(req.body);
    const { household } = await requireHousehold(req);
    const changed = await storage.changeTimeZone(household.id, req.user!.id, timeZone);
    for (const bill of changed.addedBills) billAdded(bill);
    announce(household.id, "members"); // Every time on every screen is written by this clock.
    res.json(changed.household);
  }));

  app.delete("/api/households/current", isAuthenticated, route(async (req, res) => {
    const { household } = await requireHousehold(req);
    for (const userId of await storage.deleteHousehold(household.id, req.user!.id)) disconnectUser(userId);
    res.json({ success: true });
  }));

  app.delete("/api/households/members/:userId", isAuthenticated, route(async (req, res) => {
    const targetId = req.params.userId;
    const { household } = await requireHousehold(req);
    if (targetId === req.user!.id) throw new HttpError(400, "You cannot remove yourself from the household");
    movedOut(targetId, await storage.removeMember(household.id, req.user!.id, targetId));
    void pushToUser(household.id, targetId, {
      title: "Removed from household",
      body: `${req.user!.firstName || "An admin"} removed you from ${household.name}`,
      kind: "household",
      about: ["removed", household.id],
      url: "/",
    });
    res.json({ success: true });
  }));

  // Chores
  app.get("/api/chores", isAuthenticated, route(async (req, res) => {
    const { household } = await requireHousehold(req);
    res.json(await storage.getChores(household.id));
  }));

  app.post("/api/chores", isAuthenticated, addLimit, route(async (req, res) => {
    const data = insertChoreSchema.parse(req.body);
    const { household } = await requireHousehold(req);
    const { chore, isNew } = await storage.createChore(household.id, req.user!.id, data);
    if (!isNew) return res.json(chore);

    announce(household.id, "chores");
    if (chore.assignedTo && chore.assignedTo !== req.user!.id) {
      void pushToHousehold(household.id, {
        title: "New chore for you",
        body: chore.title,
        kind: "chore",
        about: ["new chore", chore.id],
        url: "/chores",
      }, { only: [chore.assignedTo] });
    }
    res.json(chore);
  }));

  app.patch("/api/chores/:id", isAuthenticated, addLimit, route(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const updates = updateChoreSchema.parse(req.body);
    const { household } = await requireHousehold(req);
    const { chore, isFinished } = found(await storage.updateChore(household.id, req.user!.id, id, updates), "Chore");

    announce(household.id, "chores");
    if (isFinished) {
      void pushToHousehold(household.id, {
        title: "Chore done",
        body: `${req.user!.firstName || "Someone"} finished ${chore.title}`,
        kind: "chore",
        about: ["finished chore", chore.id],
        url: "/chores",
      }, { except: req.user!.id });
    }
    res.json(chore);
  }));

  app.delete("/api/chores/:id", isAuthenticated, route(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { household } = await requireHousehold(req);
    found(await storage.deleteChore(household.id, req.user!.id, id, deleteChoreSchema.parse(req.body).repeats), "Chore");
    announce(household.id, "chores");
    res.json({ success: true });
  }));

  // Expenses
  app.get("/api/expenses", isAuthenticated, route(async (req, res) => {
    const { household } = await requireHousehold(req);
    res.json(await storage.getExpenses(household.id));
  }));

  app.post("/api/expenses", isAuthenticated, addLimit, route(async (req, res) => {
    const { expense: data, splits } = createExpenseRequestSchema.parse(req.body);
    const { household } = await requireHousehold(req);
    const { expense, isNew } = await storage.createExpense(household.id, req.user!.id, data, splits);

    if (isNew) billAdded(expense, req.user!.id);
    res.json(expense);
  }));

  app.patch("/api/expenses/:id", isAuthenticated, route(async (req, res) => {
    const id = uuid.parse(req.params.id);
    stopRepeatingSchema.parse(req.body);
    const { household } = await requireHousehold(req);
    const expense = found(await storage.stopRepeatingBill(household.id, req.user!.id, id), "Expense");
    announce(household.id, "bills");
    res.json(expense);
  }));

  app.delete("/api/expenses/:id", isAuthenticated, route(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { household } = await requireHousehold(req);
    found(await storage.deleteExpense(household.id, req.user!.id, id, deleteExpenseSchema.parse(req.body)), "Expense");
    announce(household.id, "bills");
    res.json({ success: true });
  }));

  app.patch("/api/expense-splits/:id", isAuthenticated, route(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { settled } = z.object({ settled: z.boolean() }).parse(req.body);
    const { household } = await requireHousehold(req);
    const split = found(await storage.updateExpenseSplit(household.id, req.user!.id, id, settled), "Expense");
    announce(household.id, "bills");
    res.json(split);
  }));

  app.get("/api/balance", isAuthenticated, route(async (req, res) => {
    const { household } = await requireHousehold(req);
    res.json(await storage.getUserBalance(household.id, req.user!.id));
  }));

  // Calendar
  app.get("/api/calendar", isAuthenticated, route(async (req, res) => {
    const { household } = await requireHousehold(req);
    res.json(await storage.getCalendarEvents(household.id));
  }));

  app.post("/api/calendar", isAuthenticated, addLimit, route(async (req, res) => {
    const data = insertCalendarEventSchema.parse(req.body);
    const { household } = await requireHousehold(req);
    const { event, isNew } = await storage.createCalendarEvent(household.id, req.user!.id, data);
    if (!isNew) return res.json(event);

    announce(household.id, "events");
    void pushToHousehold(household.id, {
      title: "New event",
      body: event.title, // No day: the server does not know what day it is for them.
      kind: "calendar",
      about: ["new event", event.id],
      url: "/calendar",
    }, { except: req.user!.id });
    res.json(event);
  }));

  app.delete("/api/calendar-events/:id", isAuthenticated, route(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { household } = await requireHousehold(req);
    found(await storage.deleteCalendarEvent(household.id, req.user!.id, id), "Event");
    announce(household.id, "events");
    res.json({ success: true });
  }));

  // Messages
  app.get("/api/messages", isAuthenticated, route(async (req, res) => {
    const before = uuid.optional().parse(req.query.before);
    const { household } = await requireHousehold(req);
    res.set("Cache-Control", "no-store").json(await storage.getMessages(household.id, before));
  }));

  app.post("/api/messages", isAuthenticated, addLimit, route(async (req, res) => {
    const { content } = insertMessageSchema.parse(req.body);
    const { household } = await requireHousehold(req);
    const message = await storage.createMessage(household.id, req.user!.id, content);

    broadcast(household.id, { type: "new_message", message });
    void pushToHousehold(household.id, {
      title: message.user.firstName || "New message",
      body: content.length > 100 ? `${content.slice(0, 100)}…` : content,
      kind: "message",
      about: ["chat"], // one for all of it, so a busy chat does not fill the screen
      url: "/messages",
    }, { except: req.user!.id });
    res.json(message);
  }));

  // Roommate listings. Reading is open to everyone, changing is for the owner.
  app.get("/api/roommate-listings", route(async (req, res) => {
    const featured = req.query.featured === undefined ? undefined : req.query.featured === "true";
    res.json(await storage.getRoommateListings(featured));
  }));

  app.get("/api/roommate-listings/my", isAuthenticated, route(async (req, res) => {
    res.json(await storage.getUserRoommateListings(req.user!.id));
  }));

  app.get("/api/roommate-listings/:id", route(async (req, res) => {
    res.json(found(await storage.getRoommateListing(req.params.id), "Listing"));
  }));

  // The only large request there is, so it is read after the sign-in check.
  app.post("/api/roommate-listings", listingLimit, isAuthenticated, takePhotos("photos", MAX_LISTING_PHOTOS), route(async (req, res) => {
    const { listing } = z.object({ listing: jsonField.pipe(insertRoommateListingSchema) }).parse(req.body);
    const id = await storage.createRoommateListing(req.user!.id, listing, photosIn(req));
    res.json(await storage.getRoommateListing(id));
  }));

  app.get("/api/listing-photos/:id", route(async (req, res) => {
    const photo = found(await storage.getListingPhoto(req.params.id), "Photo");
    res.set("Cache-Control", "private, max-age=31536000, immutable").type("image/jpeg").send(photo);
  }));

  app.delete("/api/roommate-listings/:id", isAuthenticated, route(async (req, res) => {
    found(await storage.deleteRoommateListing(req.user!.id, req.params.id), "Listing");
    res.json({ success: true });
  }));

  // Push notifications, one device at a time.
  const device = z.object({ endpoint: z.string().min(1) });

  app.get("/api/push/public-key", (_req, res) => res.json({ publicKey: pushPublicKey }));

  app.post("/api/push/subscribe", isAuthenticated, subscribeLimit, route(async (req, res) => {
    const subscription = insertPushSubscriptionSchema.parse(req.body);
    if (isPlainlyPrivate(subscription.endpoint)) throw new HttpError(400, "That is not the address of a push service");
    await storage.savePushSubscription(req.user!.id, subscription);
    res.json({ success: true });
  }));

  app.delete("/api/push/unsubscribe", isAuthenticated, route(async (req, res) => {
    await storage.deletePushSubscription(req.user!.id, device.parse(req.body).endpoint);
    res.json({ success: true });
  }));

  app.post("/api/push/test", isAuthenticated, testLimit, route(async (req, res) => {
    await testDevice(req.user!.id, device.parse(req.body).endpoint);
    res.json({ success: true });
  }));
}
