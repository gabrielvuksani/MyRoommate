import type { Express } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import {
  changeTimeZoneSchema,
  createExpenseRequestSchema,
  insertCalendarEventSchema,
  insertChoreSchema,
  insertHouseholdSchema,
  insertMessageSchema,
  insertPushSubscriptionSchema,
  insertRoommateListingSchema,
  stopRepeatingSchema,
  updateChoreSchema,
  updateRoommateListingSchema,
} from "@shared/schema";
import { HttpError } from "./errors";
import { found, isAuthenticated, requireHousehold, route } from "./http";
import { billAdded, movedOut } from "./news";
import { pushPublicKey, pushToHousehold, pushToUser, testDevice } from "./push";
import { announce, broadcast, disconnectUser } from "./realtime";
import { storage } from "./storage";
import { isJpeg, listingPhotoUpload } from "./uploads";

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

const joinLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  message: { message: "Too many tries. Please wait a few minutes." },
});

export function registerRoutes(app: Express) {
  // Households. The last person to go has to say that the household may be deleted.
  const confirmDelete = z.boolean().optional();

  app.post("/api/households", isAuthenticated, route(async (req, res) => {
    const { confirmDelete: confirmed, ...data } = insertHouseholdSchema.extend({ confirmDelete }).parse(req.body);
    const { household, left } = await storage.createHousehold(data, req.user!.id, confirmed);
    movedOut(req.user!.id, left);
    res.json(household);
  }));

  app.post("/api/households/join", joinLimit, isAuthenticated, route(async (req, res) => {
    const body = z.object({ inviteCode: z.string().trim().min(1, "Invite code is required"), confirmDelete }).parse(req.body);
    const { household, left } = await storage.joinHousehold(body.inviteCode.toUpperCase(), req.user!.id, body.confirmDelete);
    movedOut(req.user!.id, left);
    announce(household.id, "members");
    res.json(household);
  }));

  app.post("/api/households/leave", isAuthenticated, route(async (req, res) => {
    const body = z.object({ confirmDelete }).parse(req.body);
    movedOut(req.user!.id, await storage.leaveHousehold(req.user!.id, body.confirmDelete));
    res.json({ success: true });
  }));

  app.get("/api/households/current", isAuthenticated, route(async (req, res) => {
    const { household } = await requireHousehold(req);
    res.json({ ...household, members: await storage.getHouseholdMembers(household.id) });
  }));

  app.patch("/api/households/current", isAuthenticated, route(async (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(1, "Household name is required").max(255) }).parse(req.body);
    const { household } = await requireHousehold(req);
    const renamed = await storage.renameHousehold(household.id, req.user!.id, name);
    announce(household.id, "members");
    res.json(renamed);
  }));

  app.patch("/api/households/current/time-zone", isAuthenticated, route(async (req, res) => {
    const { timeZone } = changeTimeZoneSchema.parse(req.body);
    const { household } = await requireHousehold(req);
    const changed = await storage.changeTimeZone(household.id, req.user!.id, timeZone);
    announce(household.id, "members"); // Every time on every screen is written by this clock.
    res.json(changed);
  }));

  app.delete("/api/households/current", isAuthenticated, route(async (req, res) => {
    const { household, role } = await requireHousehold(req);
    if (role !== "admin") throw new HttpError(403, "Only household admins can delete the household");
    const members = await storage.getHouseholdMembers(household.id);
    await storage.deleteHousehold(household.id);
    for (const { userId } of members) disconnectUser(userId);
    res.json({ success: true });
  }));

  app.delete("/api/households/members/:userId", isAuthenticated, route(async (req, res) => {
    const targetId = req.params.userId;
    const { household, role } = await requireHousehold(req);
    if (role !== "admin") throw new HttpError(403, "Only household admins can remove members");
    if (targetId === req.user!.id) throw new HttpError(400, "You cannot remove yourself from the household");
    movedOut(targetId, await storage.removeMember(household.id, targetId));
    void pushToUser(targetId, {
      title: "Removed from household",
      body: `${req.user!.firstName || "An admin"} removed you from ${household.name}`,
      kind: "household",
      tag: "household-removal",
      url: "/",
    });
    res.json({ success: true });
  }));

  // Chores
  app.get("/api/chores", isAuthenticated, route(async (req, res) => {
    const { household } = await requireHousehold(req);
    res.json(await storage.getChores(household.id));
  }));

  app.post("/api/chores", isAuthenticated, route(async (req, res) => {
    const data = insertChoreSchema.parse(req.body);
    const { household } = await requireHousehold(req);
    const chore = await storage.createChore(household.id, req.user!.id, data);

    announce(household.id, "chores");
    if (chore.assignedTo && chore.assignedTo !== req.user!.id) {
      void pushToUser(chore.assignedTo, {
        title: "New chore for you",
        body: chore.title,
        kind: "chore",
        tag: "chore-assignment",
        url: "/chores",
      });
    }
    res.json(chore);
  }));

  app.patch("/api/chores/:id", isAuthenticated, route(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const updates = updateChoreSchema.parse(req.body);
    const { household } = await requireHousehold(req);
    const chore = found(await storage.updateChore(household.id, req.user!.id, id, updates), "Chore");

    announce(household.id, "chores");
    if (updates.status === "done") {
      void pushToHousehold(household.id, {
        title: "Chore done",
        body: `${req.user!.firstName || "Someone"} finished ${chore.title}`,
        kind: "chore",
        tag: "chore-completed",
        url: "/chores",
      }, req.user!.id);
    }
    res.json(chore);
  }));

  app.delete("/api/chores/:id", isAuthenticated, route(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { household } = await requireHousehold(req);
    found(await storage.deleteChore(household.id, req.user!.id, id), "Chore");
    announce(household.id, "chores");
    res.json({ success: true });
  }));

  // Expenses
  app.get("/api/expenses", isAuthenticated, route(async (req, res) => {
    const { household } = await requireHousehold(req);
    res.json(await storage.getExpenses(household.id));
  }));

  app.post("/api/expenses", isAuthenticated, route(async (req, res) => {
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
    found(await storage.deleteExpense(household.id, req.user!.id, id), "Expense");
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

  app.post("/api/calendar", isAuthenticated, route(async (req, res) => {
    const data = insertCalendarEventSchema.parse(req.body);
    const { household } = await requireHousehold(req);
    const event = await storage.createCalendarEvent(household.id, req.user!.id, data);

    announce(household.id, "events");
    void pushToHousehold(household.id, {
      title: "New event",
      body: event.title, // No day: the server does not know what day it is for them.
      kind: "calendar",
      tag: "calendar-event",
      url: "/calendar",
    }, req.user!.id);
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

  app.post("/api/messages", isAuthenticated, route(async (req, res) => {
    const { content } = insertMessageSchema.parse(req.body);
    const { household } = await requireHousehold(req);
    const message = await storage.createMessage(household.id, req.user!.id, content);

    broadcast(household.id, { type: "new_message", message });
    void pushToHousehold(household.id, {
      title: message.user.firstName || "New message",
      body: content.length > 100 ? `${content.slice(0, 100)}…` : content,
      kind: "message",
      tag: "message-notification",
      url: "/messages",
    }, req.user!.id);
    res.json(message);
  }));

  // Roommate listings. Reading is open to everyone, changing is for the owner.
  app.get("/api/roommate-listings", route(async (req, res) => {
    const city = typeof req.query.city === "string" ? req.query.city : undefined;
    const featured = req.query.featured === undefined ? undefined : req.query.featured === "true";
    res.json(await storage.getRoommateListings(city, featured));
  }));

  app.get("/api/roommate-listings/my", isAuthenticated, route(async (req, res) => {
    res.json(await storage.getUserRoommateListings(req.user!.id));
  }));

  app.get("/api/roommate-listings/:id", route(async (req, res) => {
    res.json(found(await storage.getRoommateListing(req.params.id, req.user?.id), "Listing"));
  }));

  // The only large request there is, so it is read after the sign-in check.
  app.post("/api/roommate-listings", isAuthenticated, listingPhotoUpload, route(async (req, res) => {
    const { listing } = z.object({ listing: jsonField.pipe(insertRoommateListingSchema) }).parse(req.body);
    const photos = ((req.files ?? []) as Express.Multer.File[]).map((file) => file.buffer);
    if (!photos.every(isJpeg)) throw new HttpError(400, "Photos must be JPEG");
    const id = await storage.createRoommateListing(req.user!.id, listing, photos);
    res.json(await storage.getRoommateListing(id, req.user!.id));
  }));

  app.get("/api/listing-photos/:id", route(async (req, res) => {
    const photo = found(await storage.getListingPhoto(req.params.id, req.user?.id), "Photo");
    res.set("Cache-Control", "private, max-age=31536000, immutable").type("image/jpeg").send(photo);
  }));

  app.patch("/api/roommate-listings/:id", isAuthenticated, route(async (req, res) => {
    const updates = updateRoommateListingSchema.parse(req.body);
    res.json(found(await storage.updateRoommateListing(req.user!.id, req.params.id, updates), "Listing"));
  }));

  app.delete("/api/roommate-listings/:id", isAuthenticated, route(async (req, res) => {
    found(await storage.deleteRoommateListing(req.user!.id, req.params.id), "Listing");
    res.json({ success: true });
  }));

  // Push notifications, one device at a time.
  const device = z.object({ endpoint: z.string().min(1) });

  app.get("/api/push/public-key", (_req, res) => res.json({ publicKey: pushPublicKey }));

  app.post("/api/push/subscribe", isAuthenticated, route(async (req, res) => {
    await storage.savePushSubscription(req.user!.id, insertPushSubscriptionSchema.parse(req.body));
    res.json({ success: true });
  }));

  app.delete("/api/push/unsubscribe", isAuthenticated, route(async (req, res) => {
    await storage.deletePushSubscription(req.user!.id, device.parse(req.body).endpoint);
    res.json({ success: true });
  }));

  app.post("/api/push/test", isAuthenticated, route(async (req, res) => {
    await testDevice(req.user!.id, device.parse(req.body).endpoint);
    res.json({ success: true });
  }));
}
