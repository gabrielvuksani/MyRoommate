import path from "path";
import type { Express } from "express";
import { rateLimit } from "express-rate-limit";
import { customAlphabet, nanoid } from "nanoid";
import { z } from "zod";
import {
  createExpenseRequestSchema,
  insertCalendarEventSchema,
  insertChoreSchema,
  insertHouseholdSchema,
  insertMessageSchema,
  insertPushSubscriptionSchema,
  insertRoommateListingSchema,
  insertShoppingItemSchema,
  updateChoreSchema,
  updateRoommateListingSchema,
  updateShoppingItemSchema,
} from "@shared/schema";
import { found, HttpError, isAuthenticated, requireHousehold, route } from "./http";
import { pushPublicKey, pushToHousehold, pushToUser } from "./push";
import { broadcast, disconnectUser } from "./realtime";
import { storage } from "./storage";
import { uploadImage } from "./supabase";
import { imageUpload } from "./uploads";

// No 0/O or 1/I, because people read these out to each other.
const newInviteCode = customAlphabet("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 8);
const uuid = z.uuid("Not found");

const joinLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  message: { message: "Too many tries. Please wait a few minutes." },
});

async function requireMembers(householdId: string, userIds: (string | null | undefined)[]) {
  const ids = userIds.filter((id): id is string => !!id);
  if (!(await storage.areHouseholdMembers(householdId, ids))) {
    throw new HttpError(400, "Everyone involved must be in your household");
  }
}

export function registerRoutes(app: Express) {
  // Households
  app.post("/api/households", isAuthenticated, route(async (req, res) => {
    const data = insertHouseholdSchema.parse(req.body);
    const household = await storage.createHousehold(data, newInviteCode(), req.user!.id);
    disconnectUser(req.user!.id);
    res.json(household);
  }));

  app.post("/api/households/join", joinLimit, isAuthenticated, route(async (req, res) => {
    const { inviteCode } = z.object({ inviteCode: z.string().trim().min(1, "Invite code is required") }).parse(req.body);
    const household = await storage.getHouseholdByInviteCode(inviteCode.toUpperCase());
    if (!household) throw new HttpError(404, "Invalid invite code");

    const current = await storage.getUserHousehold(req.user!.id);
    if (current?.household.id === household.id) {
      throw new HttpError(400, "You are already a member of this household");
    }
    const member = await storage.joinHousehold(household.id, req.user!.id);
    disconnectUser(req.user!.id);
    res.json({ household, member });
  }));

  app.post("/api/households/leave", isAuthenticated, route(async (req, res) => {
    await storage.leaveHousehold(req.user!.id);
    disconnectUser(req.user!.id);
    res.json({ message: "Successfully left household" });
  }));

  app.get("/api/households/current", isAuthenticated, route(async (req, res) => {
    const { household } = await requireHousehold(req);
    res.json({ ...household, members: await storage.getHouseholdMembers(household.id) });
  }));

  app.patch("/api/households/current", isAuthenticated, route(async (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(1, "Household name is required").max(255) }).parse(req.body);
    const { household } = await requireHousehold(req);
    res.json(await storage.updateHousehold(household.id, { name }));
  }));

  app.delete("/api/households/current", isAuthenticated, route(async (req, res) => {
    const { household, role } = await requireHousehold(req);
    if (role !== "admin") throw new HttpError(403, "Only household admins can delete the household");
    const members = await storage.getHouseholdMembers(household.id);
    await storage.deleteHousehold(household.id);
    for (const { userId } of members) if (userId) disconnectUser(userId);
    res.json({ success: true });
  }));

  app.get("/api/households/current/members", isAuthenticated, route(async (req, res) => {
    const { household } = await requireHousehold(req);
    res.json(await storage.getHouseholdMembers(household.id));
  }));

  app.delete("/api/households/members/:userId", isAuthenticated, route(async (req, res) => {
    const targetId = req.params.userId;
    const { household, role } = await requireHousehold(req);
    if (role !== "admin") throw new HttpError(403, "Only household admins can remove members");
    if (targetId === req.user!.id) throw new HttpError(400, "You cannot remove yourself from the household");
    if (!(await storage.areHouseholdMembers(household.id, [targetId]))) {
      throw new HttpError(404, "Member not found in household");
    }

    await storage.leaveHousehold(targetId);
    await storage.setUserKickedFlag(targetId, true);
    // A new code, so they cannot walk straight back in with the old one.
    const { inviteCode } = await storage.updateHousehold(household.id, { inviteCode: newInviteCode() });

    disconnectUser(targetId, { type: "user_kicked" });
    broadcast(household.id, { type: "member_removed", userId: targetId });
    void pushToUser(targetId, {
      title: "Removed from household",
      body: `${req.user!.firstName || "An admin"} removed you from ${household.name}`,
      tag: "household-removal",
      url: "/",
    });
    res.json({ message: "Member removed successfully", newInviteCode: inviteCode });
  }));

  // Chores
  app.get("/api/chores", isAuthenticated, route(async (req, res) => {
    const { household } = await requireHousehold(req);
    res.json(await storage.getChores(household.id));
  }));

  app.post("/api/chores", isAuthenticated, route(async (req, res) => {
    const data = insertChoreSchema.parse(req.body);
    const { household } = await requireHousehold(req);
    await requireMembers(household.id, [data.assignedTo]);
    const chore = await storage.createChore(household.id, data);

    broadcast(household.id, { type: "new_chore", chore });
    if (chore.assignedTo && chore.assignedTo !== req.user!.id) {
      void pushToUser(chore.assignedTo, {
        title: "New chore for you",
        body: chore.title,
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
    await requireMembers(household.id, [updates.assignedTo]);
    const chore = found(await storage.updateChore(household.id, id, updates), "Chore");

    broadcast(household.id, { type: "chore_updated", chore });
    if (updates.status === "done") {
      void pushToHousehold(household.id, req.user!.id, {
        title: "Chore done",
        body: `${req.user!.firstName || "Someone"} finished ${chore.title}`,
        tag: "chore-completed",
        url: "/chores",
      });
    }
    res.json(chore);
  }));

  app.delete("/api/chores/:id", isAuthenticated, route(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { household } = await requireHousehold(req);
    found(await storage.deleteChore(household.id, id), "Chore");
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
    await requireMembers(household.id, [data.paidBy, ...splits.map((split) => split.userId)]);
    const expense = await storage.createExpense(household.id, data, splits);

    broadcast(household.id, { type: "new_expense", expense });
    void pushToHousehold(household.id, req.user!.id, {
      title: "New expense",
      body: `${expense.title}: $${expense.amount}`,
      tag: "new-expense",
      url: "/expenses",
    });
    res.json(expense);
  }));

  app.delete("/api/expenses/:id", isAuthenticated, route(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { household } = await requireHousehold(req);
    found(await storage.deleteExpense(household.id, id), "Expense");
    res.json({ success: true });
  }));

  app.patch("/api/expense-splits/:id", isAuthenticated, route(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { settled } = z.object({ settled: z.boolean() }).parse(req.body);
    const { household } = await requireHousehold(req);
    res.json(found(await storage.updateExpenseSplit(household.id, id, settled), "Expense"));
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

    broadcast(household.id, { type: "new_calendar_event", event });
    void pushToHousehold(household.id, req.user!.id, {
      title: "New event",
      body: `${event.title} on ${event.startDate.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`,
      tag: "calendar-event",
      url: "/calendar",
    });
    res.json(event);
  }));

  app.delete("/api/calendar-events/:id", isAuthenticated, route(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { household } = await requireHousehold(req);
    found(await storage.deleteCalendarEvent(household.id, id), "Event");
    res.json({ success: true });
  }));

  // Messages
  app.get("/api/messages", isAuthenticated, route(async (req, res) => {
    const limit = z.coerce.number().int().min(1).max(200).catch(50).parse(req.query.limit);
    const { household } = await requireHousehold(req);
    res.set("Cache-Control", "no-store").json(await storage.getMessages(household.id, limit));
  }));

  app.post("/api/messages", isAuthenticated, route(async (req, res) => {
    const { content } = insertMessageSchema.parse(req.body);
    const { household } = await requireHousehold(req);
    const message = await storage.createMessage(household.id, req.user!.id, content);

    broadcast(household.id, { type: "new_message", message });
    void pushToHousehold(household.id, req.user!.id, {
      title: message.user.firstName || "New message",
      body: content.length > 100 ? `${content.slice(0, 100)}…` : content,
      tag: "message-notification",
      url: "/messages",
    });
    res.json(message);
  }));

  // Shopping list
  app.get("/api/shopping", isAuthenticated, route(async (req, res) => {
    const { household } = await requireHousehold(req);
    res.json(await storage.getShoppingItems(household.id));
  }));

  app.post("/api/shopping", isAuthenticated, route(async (req, res) => {
    const data = insertShoppingItemSchema.parse(req.body);
    const { household } = await requireHousehold(req);
    res.json(await storage.createShoppingItem(household.id, req.user!.id, data));
  }));

  app.patch("/api/shopping/:id", isAuthenticated, route(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const updates = updateShoppingItemSchema.parse(req.body);
    const { household } = await requireHousehold(req);
    res.json(found(await storage.updateShoppingItem(household.id, req.user!.id, id, updates), "Item"));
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
    res.json(found(await storage.getRoommateListing(req.params.id), "Listing"));
  }));

  app.post("/api/roommate-listings", isAuthenticated, route(async (req, res) => {
    res.json(await storage.createRoommateListing(req.user!.id, insertRoommateListingSchema.parse(req.body)));
  }));

  app.patch("/api/roommate-listings/:id", isAuthenticated, route(async (req, res) => {
    const updates = updateRoommateListingSchema.parse(req.body);
    res.json(found(await storage.updateRoommateListing(req.user!.id, req.params.id, updates), "Listing"));
  }));

  app.delete("/api/roommate-listings/:id", isAuthenticated, route(async (req, res) => {
    found(await storage.deleteRoommateListing(req.user!.id, req.params.id), "Listing");
    res.json({ success: true });
  }));

  app.post(
    "/api/roommate-listings/upload-images",
    isAuthenticated,
    imageUpload.array("images", 5),
    route(async (req, res) => {
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files?.length) throw new HttpError(400, "No images uploaded");
      const imageUrls = await Promise.all(
        files.map((file) =>
          uploadImage(file.buffer, `listings/${req.user!.id}-${nanoid()}${path.extname(file.originalname)}`, file.mimetype),
        ),
      );
      if (imageUrls.some((url) => !url)) throw new HttpError(503, "Photos could not be saved. Please try again.");
      res.json({ imageUrls });
    }),
  );

  // Push notifications
  app.get("/api/push/public-key", (_req, res) => res.json({ publicKey: pushPublicKey }));

  app.post("/api/push/subscribe", isAuthenticated, route(async (req, res) => {
    await storage.savePushSubscription(req.user!.id, insertPushSubscriptionSchema.parse(req.body));
    res.json({ success: true });
  }));

  app.delete("/api/push/unsubscribe", isAuthenticated, route(async (req, res) => {
    const { endpoint } = z.object({ endpoint: z.string().optional() }).parse(req.body ?? {});
    await storage.deletePushSubscriptions(req.user!.id, endpoint);
    res.json({ success: true });
  }));

  app.post("/api/push/test", isAuthenticated, route(async (req, res) => {
    const reached = await pushToUser(req.user!.id, {
      title: "Test notification",
      body: "Notifications are working, even when the app is closed.",
      tag: "test-notification",
      url: "/",
    });
    if (!reached) throw new HttpError(400, "No device could be reached");
    res.json({ success: true });
  }));
}
