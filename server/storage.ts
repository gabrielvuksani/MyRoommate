import {
  MESSAGE_PAGE,
  users,
  households,
  householdMembers,
  chores,
  expenses,
  expenseSplits,
  calendarEvents,
  messages,
  shoppingItems,
  roommateListings,
  listingPhotos,
  pushSubscriptions,
  type User,
  type NewUser,
  type UpdateUser,
  type Household,
  type InsertHousehold,
  type HouseholdMember,
  type HouseholdDetails,
  type Chore,
  type ChoreDetails,
  type InsertChore,
  type UpdateChore,
  type Expense,
  type InsertExpense,
  type ExpenseSplit,
  type ExpenseDetails,
  type InsertExpenseSplit,
  type CalendarEvent,
  type CalendarEventDetails,
  type InsertCalendarEvent,
  type MessageDetails,
  type RoommateListing,
  type ListingDetails,
  type InsertRoommateListing,
  type UpdateRoommateListing,
  type PushSubscriptionRow,
  type InsertPushSubscription,
} from "@shared/schema";
import { totalsFor } from "@shared/money";
import { and, asc, desc, eq, getTableColumns, inArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { customAlphabet } from "nanoid";
import { db } from "./db";
import { HttpError } from "./errors";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

// No 0/O or 1/I, because people read these out to each other.
const newInviteCode = customAlphabet("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 8);

// The only user columns that ever leave the server in someone else's response.
const publicUser = (table: typeof users) => ({
  id: table.id,
  firstName: table.firstName,
  lastName: table.lastName,
  profileImageUrl: table.profileImageUrl,
  profileColor: table.profileColor,
});
const householdUser = (table: typeof users) => ({ ...publicUser(table), email: table.email });

// A listing that is not active is only there for its owner.
const visibleTo = (viewerId?: string) =>
  or(eq(roommateListings.isActive, true), viewerId ? eq(roommateListings.createdBy, viewerId) : undefined);

/**
 * Everything that belongs to a household takes the household id as well as the
 * row id. A row from another household is simply not found.
 */
export class DatabaseStorage {
  // Users
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return user;
  }

  /** Undefined when the email already has an account. */
  async createUser(user: NewUser): Promise<User | undefined> {
    const [created] = await db.insert(users).values(user).onConflictDoNothing({ target: users.email }).returning();
    return created;
  }

  async updateUser(id: string, updates: UpdateUser): Promise<User | undefined> {
    const [user] = await db
      .update(users)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  async updateUserProfileImage(id: string, profileImageUrl: string | null): Promise<User | undefined> {
    const [user] = await db
      .update(users)
      .set({ profileImageUrl, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  async clearKickedFlag(id: string): Promise<void> {
    await db.update(users).set({ wasKickedFromHousehold: false }).where(eq(users.id, id));
  }

  // Households
  /**
   * The one way out of a household: leaving, moving, being removed, and closing an
   * account. Call it inside a transaction. Says which household people are still
   * living in, or null when nobody is left behind.
   */
  private async moveOut(
    tx: Transaction,
    userId: string,
    options: { from?: string; joining?: string; removed?: boolean; confirmDelete?: boolean } = {},
  ): Promise<string | null> {
    // Holding the person makes their own moves happen one after the other. Holding the
    // households, always in the same order, keeps two people from getting in each other's way.
    await tx.update(users).set({ wasKickedFromHousehold: !!options.removed }).where(eq(users.id, userId));
    const [membership] = await tx.select().from(householdMembers).where(eq(householdMembers.userId, userId));
    if (options.from && membership?.householdId !== options.from) throw new HttpError(404, "Member not found in household");
    const ids = [membership?.householdId, options.joining].filter((id) => id !== undefined);
    if (ids.length === 0) return null;
    await tx.select({ id: households.id }).from(households).where(inArray(households.id, ids)).orderBy(households.id).for("update");

    const members = await tx
      .select()
      .from(householdMembers)
      .where(eq(householdMembers.householdId, ids[0]))
      .orderBy(asc(householdMembers.joinedAt), asc(householdMembers.id));
    const me = members.find((member) => member.userId === userId);
    if (!me) return null;
    if (me.householdId === options.joining) throw new HttpError(400, "You are already a member of this household");

    const stay = members.filter((member) => member !== me);
    if (stay.length === 0) {
      if (!options.confirmDelete) {
        throw new HttpError(409, "You are the last one here. Leaving deletes the household and everything in it.");
      }
      await this.wipeHousehold(tx, me.householdId);
      return null;
    }
    await tx.delete(householdMembers).where(eq(householdMembers.id, me.id));
    if (!stay.some((member) => member.role === "admin")) {
      await tx.update(householdMembers).set({ role: "admin" }).where(eq(householdMembers.id, stay[0].id));
    }
    // A new code, so nobody walks back in with the old one.
    await tx.update(households).set({ inviteCode: newInviteCode(), updatedAt: new Date() }).where(eq(households.id, me.householdId));
    return me.householdId;
  }

  async createHousehold(household: InsertHousehold, userId: string, confirmDelete?: boolean) {
    return db.transaction(async (tx) => {
      const left = await this.moveOut(tx, userId, { confirmDelete });
      const [created] = await tx
        .insert(households)
        .values({ ...household, inviteCode: newInviteCode(), createdBy: userId })
        .returning();
      await tx.insert(householdMembers).values({ householdId: created.id, userId, role: "admin" });
      return { household: created, left };
    });
  }

  async joinHousehold(inviteCode: string, userId: string, confirmDelete?: boolean) {
    return db.transaction(async (tx) => {
      const byCode = tx.select().from(households).where(eq(households.inviteCode, inviteCode));
      const [target] = await byCode;
      if (!target) throw new HttpError(404, "Invalid invite code");
      const left = await this.moveOut(tx, userId, { joining: target.id, confirmDelete });
      // The code may have changed while waiting for someone else to leave.
      const [household] = await byCode;
      if (!household) throw new HttpError(404, "Invalid invite code");
      await tx.insert(householdMembers).values({ householdId: household.id, userId });
      return { household, left };
    });
  }

  async leaveHousehold(userId: string, confirmDelete?: boolean): Promise<string | null> {
    return db.transaction((tx) => this.moveOut(tx, userId, { confirmDelete }));
  }

  async removeMember(householdId: string, userId: string): Promise<void> {
    await db.transaction((tx) => this.moveOut(tx, userId, { from: householdId, removed: true }));
  }

  async renameHousehold(id: string, name: string): Promise<Household> {
    const [household] = await db.update(households).set({ name, updatedAt: new Date() }).where(eq(households.id, id)).returning();
    return household;
  }

  async getHouseholdMembers(householdId: string): Promise<HouseholdDetails["members"]> {
    return db
      .select({ ...getTableColumns(householdMembers), user: householdUser(users) })
      .from(householdMembers)
      .innerJoin(users, eq(householdMembers.userId, users.id))
      .where(eq(householdMembers.householdId, householdId))
      .orderBy(asc(householdMembers.joinedAt));
  }

  async getUserHousehold(userId: string): Promise<(HouseholdMember & { household: Household }) | undefined> {
    const [membership] = await db
      .select({ ...getTableColumns(householdMembers), household: households })
      .from(householdMembers)
      .innerJoin(households, eq(householdMembers.householdId, households.id))
      .where(eq(householdMembers.userId, userId));
    return membership;
  }

  /** True when every id belongs to someone in the household. */
  async areHouseholdMembers(householdId: string, userIds: string[]): Promise<boolean> {
    const wanted = Array.from(new Set(userIds));
    if (wanted.length === 0) return true;
    const found = await db
      .selectDistinct({ userId: householdMembers.userId })
      .from(householdMembers)
      .where(and(eq(householdMembers.householdId, householdId), inArray(householdMembers.userId, wanted)));
    return found.length === wanted.length;
  }

  async deleteHousehold(householdId: string): Promise<void> {
    await db.transaction((tx) => this.wipeHousehold(tx, householdId));
  }

  private async wipeHousehold(tx: Transaction, householdId: string): Promise<void> {
    await tx.select({ id: households.id }).from(households).where(eq(households.id, householdId)).for("update");
    const ids = tx.select({ id: expenses.id }).from(expenses).where(eq(expenses.householdId, householdId));
    await tx.delete(expenseSplits).where(inArray(expenseSplits.expenseId, ids));
    await tx.delete(messages).where(eq(messages.householdId, householdId));
    await tx.delete(expenses).where(eq(expenses.householdId, householdId));
    await tx.delete(chores).where(eq(chores.householdId, householdId));
    await tx.delete(calendarEvents).where(eq(calendarEvents.householdId, householdId));
    await tx.delete(shoppingItems).where(eq(shoppingItems.householdId, householdId));
    await tx.delete(householdMembers).where(eq(householdMembers.householdId, householdId));
    await tx.delete(households).where(eq(households.id, householdId));
  }

  // Chores
  async createChore(householdId: string, chore: InsertChore): Promise<Chore> {
    const completedAt = chore.status === "done" ? new Date() : null;
    const [created] = await db.insert(chores).values({ ...chore, householdId, completedAt }).returning();
    return created;
  }

  async getChores(householdId: string): Promise<ChoreDetails[]> {
    return db
      .select({ ...getTableColumns(chores), assignedUser: householdUser(users) })
      .from(chores)
      .leftJoin(users, eq(chores.assignedTo, users.id))
      .where(eq(chores.householdId, householdId))
      .orderBy(asc(chores.createdAt));
  }

  async updateChore(householdId: string, id: string, updates: UpdateChore): Promise<Chore | undefined> {
    // The moment it became done stays, even if it is marked done again.
    const completedAt =
      updates.status === undefined ? undefined : updates.status === "done" ? sql`coalesce(${chores.completedAt}, now())` : null;
    const [updated] = await db
      .update(chores)
      .set({ ...updates, completedAt, updatedAt: new Date() })
      .where(and(eq(chores.id, id), eq(chores.householdId, householdId)))
      .returning();
    return updated;
  }

  async deleteChore(householdId: string, id: string): Promise<boolean> {
    const deleted = await db
      .delete(chores)
      .where(and(eq(chores.id, id), eq(chores.householdId, householdId)))
      .returning({ id: chores.id });
    return deleted.length > 0;
  }

  // Expenses
  /** Saving the same bill again returns the first one, so a lost answer never bills people twice. */
  async createExpense(
    householdId: string,
    userId: string,
    expense: InsertExpense,
    splits: InsertExpenseSplit[],
  ): Promise<{ expense: Expense; isNew: boolean }> {
    return db.transaction(async (tx) => {
      // The new row refers to the household, so Postgres keeps anyone from joining or
      // leaving (they lock it) until the shares are checked and saved.
      const [created] = await tx
        .insert(expenses)
        .values({ ...expense, householdId, createdBy: userId })
        .onConflictDoNothing({ target: expenses.id })
        .returning();
      if (!created) {
        const [first] = await tx
          .select()
          .from(expenses)
          .where(and(eq(expenses.id, expense.id), eq(expenses.householdId, householdId), eq(expenses.createdBy, userId)));
        if (!first) throw new HttpError(409, "This bill could not be saved. Please go back and add it again.");
        return { expense: first, isNew: false };
      }

      const rows = await tx
        .select({ userId: householdMembers.userId })
        .from(householdMembers)
        .where(eq(householdMembers.householdId, householdId));
      const members = new Set(rows.map((row) => row.userId));
      const allLiveHere = splits.every((split) => members.has(split.userId));
      if (expense.splitType === "equal" && !(allLiveHere && splits.length === members.size)) {
        throw new HttpError(409, "Someone joined or left. Check the shares and save again.");
      }
      if (!allLiveHere || !members.has(expense.paidBy)) {
        throw new HttpError(400, "Everyone involved must be in your household");
      }
      await tx.insert(expenseSplits).values(splits.map((split) => ({ ...split, expenseId: created.id })));
      return { expense: created, isNew: true };
    });
  }

  async getExpenses(
    householdId: string,
  ): Promise<ExpenseDetails[]> {
    const rows = await db
      .select({ ...getTableColumns(expenses), paidByUser: householdUser(users) })
      .from(expenses)
      .innerJoin(users, eq(expenses.paidBy, users.id))
      .where(eq(expenses.householdId, householdId))
      .orderBy(desc(expenses.createdAt));
    if (rows.length === 0) return [];

    const splits = await db
      .select({ ...getTableColumns(expenseSplits), user: householdUser(users) })
      .from(expenseSplits)
      .innerJoin(users, eq(expenseSplits.userId, users.id))
      .where(inArray(expenseSplits.expenseId, rows.map((row) => row.id)));
    return rows.map((row) => ({ ...row, splits: splits.filter((split) => split.expenseId === row.id) }));
  }

  async updateExpenseSplit(householdId: string, id: string, settled: boolean): Promise<ExpenseSplit | undefined> {
    const ids = db.select({ id: expenses.id }).from(expenses).where(eq(expenses.householdId, householdId));
    const [updated] = await db
      .update(expenseSplits)
      .set({ settled, settledAt: settled ? new Date() : null })
      .where(and(eq(expenseSplits.id, id), inArray(expenseSplits.expenseId, ids)))
      .returning();
    return updated;
  }

  async deleteExpense(householdId: string, id: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const [expense] = await tx
        .select({ id: expenses.id })
        .from(expenses)
        .where(and(eq(expenses.id, id), eq(expenses.householdId, householdId)));
      if (!expense) return false;
      await tx.delete(expenseSplits).where(eq(expenseSplits.expenseId, id));
      await tx.delete(expenses).where(eq(expenses.id, id));
      return true;
    });
  }

  async getUserBalance(householdId: string, userId: string) {
    return totalsFor(await this.getExpenses(householdId), userId);
  }

  // Calendar
  async createCalendarEvent(householdId: string, userId: string, event: InsertCalendarEvent): Promise<CalendarEvent> {
    const [created] = await db.insert(calendarEvents).values({ ...event, householdId, createdBy: userId }).returning();
    return created;
  }

  async getCalendarEvents(householdId: string): Promise<CalendarEventDetails[]> {
    return db
      .select({ ...getTableColumns(calendarEvents), creator: householdUser(users) })
      .from(calendarEvents)
      .innerJoin(users, eq(calendarEvents.createdBy, users.id))
      .where(eq(calendarEvents.householdId, householdId))
      .orderBy(asc(calendarEvents.startDate));
  }

  async deleteCalendarEvent(householdId: string, id: string): Promise<boolean> {
    const deleted = await db
      .delete(calendarEvents)
      .where(and(eq(calendarEvents.id, id), eq(calendarEvents.householdId, householdId)))
      .returning({ id: calendarEvents.id });
    return deleted.length > 0;
  }

  // Messages
  async createMessage(householdId: string, userId: string, content: string): Promise<MessageDetails> {
    const [created] = await db.insert(messages).values({ content, householdId, userId }).returning();
    const [user] = await db.select(householdUser(users)).from(users).where(eq(users.id, userId));
    return { ...created, user };
  }

  /** One page, oldest first: the latest, or the ones just before a message already shown. */
  async getMessages(householdId: string, before?: string): Promise<MessageDetails[]> {
    const known = alias(messages, "known");
    const cursor = before
      ? sql`(${messages.createdAt}, ${messages.id}) < (${db
          .select({ createdAt: known.createdAt, id: known.id })
          .from(known)
          .where(and(eq(known.id, before), eq(known.householdId, householdId)))})`
      : undefined;
    const latest = await db
      .select({ ...getTableColumns(messages), user: householdUser(users) })
      .from(messages)
      .innerJoin(users, eq(messages.userId, users.id))
      .where(and(eq(messages.householdId, householdId), cursor))
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(MESSAGE_PAGE);
    return latest.reverse();
  }

  // Roommate listings. Anyone can read these without signing in.
  async createRoommateListing(userId: string, listing: InsertRoommateListing, photos: Buffer[]): Promise<string> {
    return db.transaction(async (tx) => {
      // The newest listing is the featured one.
      await tx.update(roommateListings).set({ featured: false }).where(eq(roommateListings.featured, true));
      const [{ id }] = await tx
        .insert(roommateListings)
        .values({ ...listing, createdBy: userId, featured: true })
        .returning({ id: roommateListings.id });
      if (photos.length > 0) {
        await tx.insert(listingPhotos).values(photos.map((data, position) => ({ listingId: id, position, data })));
      }
      return id;
    });
  }

  private listings(...conditions: (SQL | undefined)[]): Promise<ListingDetails[]> {
    const images = sql<string[]>`array(
      select '/api/listing-photos/' || ${listingPhotos.id} from ${listingPhotos}
      where ${listingPhotos.listingId} = ${roommateListings.id} order by ${listingPhotos.position}
    )`;
    return db
      .select({ ...getTableColumns(roommateListings), creator: publicUser(users), images })
      .from(roommateListings)
      .leftJoin(users, eq(roommateListings.createdBy, users.id))
      .where(and(...conditions))
      .orderBy(desc(roommateListings.featured), desc(roommateListings.createdAt));
  }

  getRoommateListings(city?: string, featured?: boolean): Promise<ListingDetails[]> {
    return this.listings(
      eq(roommateListings.isActive, true),
      city ? eq(roommateListings.city, city) : undefined,
      featured === undefined ? undefined : eq(roommateListings.featured, featured),
    );
  }

  async getRoommateListing(id: string, viewerId?: string): Promise<ListingDetails | undefined> {
    const [listing] = await this.listings(eq(roommateListings.id, id), visibleTo(viewerId));
    return listing;
  }

  getUserRoommateListings(userId: string): Promise<ListingDetails[]> {
    return this.listings(eq(roommateListings.createdBy, userId));
  }

  async getListingPhoto(id: string, viewerId?: string): Promise<Buffer | undefined> {
    const [photo] = await db
      .select({ data: listingPhotos.data })
      .from(listingPhotos)
      .innerJoin(roommateListings, eq(listingPhotos.listingId, roommateListings.id))
      .where(and(eq(listingPhotos.id, id), visibleTo(viewerId)));
    return photo?.data;
  }

  async updateRoommateListing(
    userId: string,
    id: string,
    updates: UpdateRoommateListing,
  ): Promise<RoommateListing | undefined> {
    const [updated] = await db
      .update(roommateListings)
      .set({ ...updates, updatedAt: new Date() })
      .where(and(eq(roommateListings.id, id), eq(roommateListings.createdBy, userId)))
      .returning();
    return updated;
  }

  async deleteRoommateListing(userId: string, id: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const [deleted] = await tx
        .delete(roommateListings)
        .where(and(eq(roommateListings.id, id), eq(roommateListings.createdBy, userId)))
        .returning({ featured: roommateListings.featured });
      if (deleted?.featured) {
        const newest = tx
          .select({ id: roommateListings.id })
          .from(roommateListings)
          .where(eq(roommateListings.isActive, true))
          .orderBy(desc(roommateListings.createdAt))
          .limit(1);
        await tx.update(roommateListings).set({ featured: true }).where(eq(roommateListings.id, newest));
      }
      return !!deleted;
    });
  }

  // Push subscriptions
  async savePushSubscription(userId: string, { endpoint, keys, kinds }: InsertPushSubscription): Promise<void> {
    const device = { userId, p256dhKey: keys.p256dh, authKey: keys.auth, kinds, isActive: true };
    await db
      .insert(pushSubscriptions)
      .values({ endpoint, ...device })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: device });
  }

  async deletePushSubscription(userId: string, endpoint: string): Promise<void> {
    await db
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
  }

  async deactivatePushSubscription(endpoint: string): Promise<void> {
    await db.update(pushSubscriptions).set({ isActive: false }).where(eq(pushSubscriptions.endpoint, endpoint));
  }

  async getUserPushSubscriptions(userId: string): Promise<PushSubscriptionRow[]> {
    return db
      .select()
      .from(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.isActive, true)));
  }

  async getHouseholdPushSubscriptions(householdId: string): Promise<PushSubscriptionRow[]> {
    return db
      .select(getTableColumns(pushSubscriptions))
      .from(pushSubscriptions)
      .innerJoin(householdMembers, eq(pushSubscriptions.userId, householdMembers.userId))
      .where(and(eq(householdMembers.householdId, householdId), eq(pushSubscriptions.isActive, true)));
  }
}

export const storage = new DatabaseStorage();
