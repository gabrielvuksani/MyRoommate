import {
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
  pushSubscriptions,
  type User,
  type NewUser,
  type PublicUser,
  type HouseholdUser,
  type UpdateUser,
  type Household,
  type InsertHousehold,
  type HouseholdMember,
  type Chore,
  type InsertChore,
  type UpdateChore,
  type Expense,
  type InsertExpense,
  type ExpenseSplit,
  type InsertExpenseSplit,
  type CalendarEvent,
  type InsertCalendarEvent,
  type Message,
  type ShoppingItem,
  type InsertShoppingItem,
  type UpdateShoppingItem,
  type RoommateListing,
  type InsertRoommateListing,
  type UpdateRoommateListing,
  type PushSubscriptionRow,
  type InsertPushSubscription,
} from "@shared/schema";
import { and, asc, desc, eq, getTableColumns, inArray, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "./db";

// The only user columns that ever leave the server in someone else's response.
const publicUser = (table: typeof users) => ({
  id: table.id,
  firstName: table.firstName,
  lastName: table.lastName,
  profileImageUrl: table.profileImageUrl,
  profileColor: table.profileColor,
});
const householdUser = (table: typeof users) => ({ ...publicUser(table), email: table.email });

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

  async createUser(user: NewUser): Promise<User> {
    const [created] = await db.insert(users).values(user).returning();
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

  async setUserKickedFlag(id: string, kicked: boolean): Promise<void> {
    await db.update(users).set({ wasKickedFromHousehold: kicked, updatedAt: new Date() }).where(eq(users.id, id));
  }

  // Households
  async createHousehold(household: InsertHousehold, inviteCode: string, userId: string): Promise<Household> {
    return db.transaction(async (tx) => {
      await tx.delete(householdMembers).where(eq(householdMembers.userId, userId));
      const [created] = await tx
        .insert(households)
        .values({ ...household, inviteCode, createdBy: userId })
        .returning();
      await tx.insert(householdMembers).values({ householdId: created.id, userId, role: "admin" });
      return created;
    });
  }

  async getHouseholdByInviteCode(code: string): Promise<Household | undefined> {
    const [household] = await db.select().from(households).where(eq(households.inviteCode, code));
    return household;
  }

  async updateHousehold(id: string, updates: { name?: string; inviteCode?: string }): Promise<Household> {
    const [household] = await db
      .update(households)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(households.id, id))
      .returning();
    return household;
  }

  /** Someone lives in one household at a time, so joining leaves the previous one. */
  async joinHousehold(householdId: string, userId: string): Promise<HouseholdMember> {
    return db.transaction(async (tx) => {
      await tx.delete(householdMembers).where(eq(householdMembers.userId, userId));
      const [member] = await tx.insert(householdMembers).values({ householdId, userId, role: "member" }).returning();
      return member;
    });
  }

  async leaveHousehold(userId: string): Promise<void> {
    await db.delete(householdMembers).where(eq(householdMembers.userId, userId));
  }

  async getHouseholdMembers(householdId: string): Promise<(HouseholdMember & { user: HouseholdUser })[]> {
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
    await db.transaction(async (tx) => {
      const ids = tx.select({ id: expenses.id }).from(expenses).where(eq(expenses.householdId, householdId));
      await tx.delete(expenseSplits).where(inArray(expenseSplits.expenseId, ids));
      await tx.delete(messages).where(eq(messages.householdId, householdId));
      await tx.delete(expenses).where(eq(expenses.householdId, householdId));
      await tx.delete(chores).where(eq(chores.householdId, householdId));
      await tx.delete(calendarEvents).where(eq(calendarEvents.householdId, householdId));
      await tx.delete(shoppingItems).where(eq(shoppingItems.householdId, householdId));
      await tx.delete(householdMembers).where(eq(householdMembers.householdId, householdId));
      await tx.delete(households).where(eq(households.id, householdId));
    });
  }

  // Chores
  async createChore(householdId: string, chore: InsertChore): Promise<Chore> {
    const [created] = await db.insert(chores).values({ ...chore, householdId }).returning();
    return created;
  }

  async getChores(householdId: string): Promise<(Chore & { assignedUser: HouseholdUser | null })[]> {
    return db
      .select({ ...getTableColumns(chores), assignedUser: householdUser(users) })
      .from(chores)
      .leftJoin(users, eq(chores.assignedTo, users.id))
      .where(eq(chores.householdId, householdId))
      .orderBy(asc(chores.createdAt));
  }

  async updateChore(householdId: string, id: string, updates: UpdateChore): Promise<Chore | undefined> {
    const [updated] = await db
      .update(chores)
      .set({ ...updates, updatedAt: new Date() })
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
  async createExpense(householdId: string, expense: InsertExpense, splits: InsertExpenseSplit[]): Promise<Expense> {
    return db.transaction(async (tx) => {
      const [created] = await tx.insert(expenses).values({ ...expense, householdId }).returning();
      await tx.insert(expenseSplits).values(splits.map((split) => ({ ...split, expenseId: created.id })));
      return created;
    });
  }

  async getExpenses(
    householdId: string,
  ): Promise<(Expense & { paidByUser: HouseholdUser; splits: (ExpenseSplit & { user: HouseholdUser })[] })[]> {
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

  async getUserBalance(householdId: string, userId: string): Promise<{ totalOwed: number; totalOwing: number }> {
    const unsettled = async (paidByUser: boolean) => {
      const [row] = await db
        .select({ total: sql<string>`COALESCE(SUM(${expenseSplits.amount}), 0)` })
        .from(expenseSplits)
        .innerJoin(expenses, eq(expenseSplits.expenseId, expenses.id))
        .where(
          and(
            eq(expenses.householdId, householdId),
            eq(expenseSplits.settled, false),
            paidByUser ? eq(expenses.paidBy, userId) : ne(expenses.paidBy, userId),
            paidByUser ? ne(expenseSplits.userId, userId) : eq(expenseSplits.userId, userId),
          ),
        );
      return Number(row.total);
    };
    return { totalOwed: await unsettled(true), totalOwing: await unsettled(false) };
  }

  // Calendar
  async createCalendarEvent(householdId: string, userId: string, event: InsertCalendarEvent): Promise<CalendarEvent> {
    const [created] = await db.insert(calendarEvents).values({ ...event, householdId, createdBy: userId }).returning();
    return created;
  }

  async getCalendarEvents(householdId: string): Promise<(CalendarEvent & { creator: HouseholdUser })[]> {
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
  async createMessage(householdId: string, userId: string, content: string): Promise<Message & { user: HouseholdUser }> {
    const [created] = await db.insert(messages).values({ content, householdId, userId }).returning();
    const [user] = await db.select(householdUser(users)).from(users).where(eq(users.id, userId));
    return { ...created, user };
  }

  async getMessages(householdId: string, limit: number): Promise<(Message & { user: HouseholdUser })[]> {
    const latest = await db
      .select({ ...getTableColumns(messages), user: householdUser(users) })
      .from(messages)
      .innerJoin(users, eq(messages.userId, users.id))
      .where(eq(messages.householdId, householdId))
      .orderBy(desc(messages.createdAt))
      .limit(limit);
    return latest.reverse();
  }

  // Shopping list
  async createShoppingItem(householdId: string, userId: string, item: InsertShoppingItem): Promise<ShoppingItem> {
    const [created] = await db.insert(shoppingItems).values({ ...item, householdId, createdBy: userId }).returning();
    return created;
  }

  async getShoppingItems(
    householdId: string,
  ): Promise<(ShoppingItem & { creator: HouseholdUser; completedByUser: HouseholdUser | null })[]> {
    const creator = alias(users, "creator") as unknown as typeof users;
    const completer = alias(users, "completer") as unknown as typeof users;
    return db
      .select({
        ...getTableColumns(shoppingItems),
        creator: householdUser(creator),
        completedByUser: householdUser(completer),
      })
      .from(shoppingItems)
      .innerJoin(creator, eq(shoppingItems.createdBy, creator.id))
      .leftJoin(completer, eq(shoppingItems.completedBy, completer.id))
      .where(eq(shoppingItems.householdId, householdId))
      .orderBy(asc(shoppingItems.completed), desc(shoppingItems.createdAt)) as any;
  }

  async updateShoppingItem(
    householdId: string,
    userId: string,
    id: string,
    updates: UpdateShoppingItem,
  ): Promise<ShoppingItem | undefined> {
    const completion =
      updates.completed == null
        ? {}
        : { completedBy: updates.completed ? userId : null, completedAt: updates.completed ? new Date() : null };
    const [updated] = await db
      .update(shoppingItems)
      .set({ ...updates, ...completion })
      .where(and(eq(shoppingItems.id, id), eq(shoppingItems.householdId, householdId)))
      .returning();
    return updated;
  }

  // Roommate listings. Anyone can read these without signing in.
  async createRoommateListing(userId: string, listing: InsertRoommateListing): Promise<RoommateListing> {
    return db.transaction(async (tx) => {
      // The newest listing is the featured one.
      await tx.update(roommateListings).set({ featured: false }).where(eq(roommateListings.featured, true));
      const [created] = await tx
        .insert(roommateListings)
        .values({ ...listing, createdBy: userId, featured: true })
        .returning();
      return created;
    });
  }

  async getRoommateListings(
    city?: string,
    featured?: boolean,
  ): Promise<(RoommateListing & { creator: PublicUser | null })[]> {
    return db
      .select({ ...getTableColumns(roommateListings), creator: publicUser(users) })
      .from(roommateListings)
      .leftJoin(users, eq(roommateListings.createdBy, users.id))
      .where(
        and(
          eq(roommateListings.isActive, true),
          city ? eq(roommateListings.city, city) : undefined,
          featured === undefined ? undefined : eq(roommateListings.featured, featured),
        ),
      )
      .orderBy(desc(roommateListings.featured), desc(roommateListings.createdAt));
  }

  async getRoommateListing(id: string): Promise<(RoommateListing & { creator: PublicUser | null }) | undefined> {
    const [listing] = await db
      .select({ ...getTableColumns(roommateListings), creator: publicUser(users) })
      .from(roommateListings)
      .leftJoin(users, eq(roommateListings.createdBy, users.id))
      .where(eq(roommateListings.id, id));
    return listing;
  }

  async getUserRoommateListings(userId: string): Promise<RoommateListing[]> {
    return db
      .select()
      .from(roommateListings)
      .where(eq(roommateListings.createdBy, userId))
      .orderBy(desc(roommateListings.createdAt));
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
    const deleted = await db
      .delete(roommateListings)
      .where(and(eq(roommateListings.id, id), eq(roommateListings.createdBy, userId)))
      .returning({ id: roommateListings.id });
    return deleted.length > 0;
  }

  // Push subscriptions
  async savePushSubscription(userId: string, { endpoint, keys }: InsertPushSubscription): Promise<void> {
    const device = { userId, p256dhKey: keys.p256dh, authKey: keys.auth, isActive: true };
    await db
      .insert(pushSubscriptions)
      .values({ endpoint, ...device })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: device });
  }

  async deletePushSubscriptions(userId: string, endpoint?: string): Promise<void> {
    await db
      .delete(pushSubscriptions)
      .where(
        and(eq(pushSubscriptions.userId, userId), endpoint ? eq(pushSubscriptions.endpoint, endpoint) : undefined),
      );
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
