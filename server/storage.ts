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
  passwordResets,
  reminders,
  sessions,
  type Account,
  type NewAccount,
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
  type Debt,
} from "@shared/schema";
import {
  addDays, choreMoment, dayOf, eventOnClock, momentAt, MORNING, nextBillDate, nextDateAfter, nextDueDate, nextEventMoment,
  outlastsRepeat, reminderMoment, sameClock, type Reminder,
} from "@shared/dates";
import { debtsFor, formatCents, splitEvenly, toCents, totalsFor } from "@shared/money";
import { and, asc, desc, eq, exists, getTableColumns, gt, inArray, isNotNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { customAlphabet } from "nanoid";
import { db } from "./db";
import { HttpError } from "./errors";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Home = Awaited<ReturnType<DatabaseStorage["holdHome"]>>;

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

// A deleted account keeps its row, so anything done as that person has to ask for this.
const account = (id: string) => and(eq(users.id, id), isNotNull(users.email));
const signedOut = () => new HttpError(401, "Please sign in again");

/** What someone leaves behind: the household, and the names of bills that cannot repeat without them. */
export interface Left {
  householdId: string;
  stoppedBills: string[];
}

export interface DueReminder {
  id: string;
  /** Until when it is ours to send. */
  takenUntil: Date;
  startsAt: Date;
  kind: "chore" | "calendar";
  itemId: string;
  title: string;
  hasTime: boolean;
  householdId: string;
  timeZone: string;
  /** The people it is for, or null for everyone at home. */
  userIds: string[] | null;
}

// A listing that is not active is only there for its owner.
const visibleTo = (viewerId?: string) =>
  or(eq(roommateListings.isActive, true), viewerId ? eq(roommateListings.createdBy, viewerId) : undefined);

/**
 * Everything that belongs to a household takes the household id as well as the
 * row id. A row from another household is simply not found.
 */
export class DatabaseStorage {
  // Users
  async getUser(id: string): Promise<Account | undefined> {
    const [user] = await db.select().from(users).where(account(id));
    return user as Account | undefined;
  }

  async getUserByEmail(email: string): Promise<Account | undefined> {
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return user as Account | undefined;
  }

  /** Undefined when the email already has an account. */
  async createUser(user: NewAccount): Promise<Account | undefined> {
    const [created] = await db.insert(users).values(user).onConflictDoNothing({ target: users.email }).returning();
    return created as Account | undefined;
  }

  async updateUser(id: string, updates: UpdateUser | { profileImageUrl: string | null }): Promise<Account | undefined> {
    const [user] = await db
      .update(users)
      .set({ ...updates, updatedAt: new Date() })
      .where(account(id))
      .returning();
    return user as Account | undefined;
  }

  /** Keeps an account from being deleted until something new for it is saved. */
  private async holdAccount(tx: Transaction, id: string): Promise<void> {
    const [user] = await tx.select({ id: users.id }).from(users).where(account(id)).for("key share");
    if (!user) throw signedOut();
  }

  /** Replaces any link they had. Undefined when nobody has this email. */
  async createPasswordReset(email: string, tokenHash: string, expiresAt: Date): Promise<Account | undefined> {
    return db.transaction(async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.email, email)).for("key share");
      if (!user) return undefined;
      await tx
        .insert(passwordResets)
        .values({ userId: user.id, tokenHash, expiresAt })
        .onConflictDoUpdate({ target: passwordResets.userId, set: { tokenHash, expiresAt } });
      return user as Account;
    });
  }

  /** Uses up a link and signs the person out everywhere. Undefined when the link is not good any more. */
  async resetPassword(tokenHash: string, password: string): Promise<Account | undefined> {
    return db.transaction(async (tx) => {
      const [link] = await tx.select().from(passwordResets).where(eq(passwordResets.tokenHash, tokenHash));
      if (!link) return undefined;
      // The person first, like everywhere else, and then the link, which only one of two tries can take.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, link.userId)).for("update");
      const [taken] = await tx
        .delete(passwordResets)
        .where(and(eq(passwordResets.tokenHash, tokenHash), gt(passwordResets.expiresAt, new Date())))
        .returning();
      if (!taken) return undefined;
      const [user] = await tx.update(users).set({ password, updatedAt: new Date() }).where(account(link.userId)).returning();
      await this.endSessions(tx, link.userId);
      return user as Account;
    });
  }

  /** Signs someone out on every device. Those devices get no more notifications either. */
  private async endSessions(tx: Transaction, userId: string): Promise<void> {
    await tx.delete(sessions).where(sql`${sessions.sess} -> 'passport' ->> 'user' = ${userId}`);
    await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  }

  /** Removes everything about someone except their part in what the household shares. */
  async deleteAccount(userId: string, confirmDelete?: boolean): Promise<{ left: Left | null; photo: string | null }> {
    return db.transaction(async (tx) => {
      const left = await this.moveOut(tx, userId, { confirmDelete });
      // Held only now, because a bill being saved at home may still be waiting for this person.
      const [{ photo }] = await tx.select({ photo: users.profileImageUrl }).from(users).where(eq(users.id, userId)).for("update");
      await this.removeListings(tx, eq(roommateListings.createdBy, userId));
      await tx.delete(passwordResets).where(eq(passwordResets.userId, userId));
      await this.endSessions(tx, userId);
      await tx
        .update(users)
        .set({
          firstName: "Former member", lastName: null, email: null, password: null, phoneNumber: null, dateOfBirth: null,
          profileImageUrl: null, profileColor: null, verificationToken: null, verified: false, idVerified: false,
          wasKickedFromHousehold: false, updatedAt: new Date(),
        })
        .where(eq(users.id, userId));
      return { left, photo };
    });
  }

  async clearKickedFlag(id: string): Promise<void> {
    await db.update(users).set({ wasKickedFromHousehold: false }).where(eq(users.id, id));
  }

  // Households
  /**
   * The one way out of a household: leaving, moving, being removed, and closing an
   * account. Call it inside a transaction. Null when nobody is left behind.
   */
  private async moveOut(
    tx: Transaction,
    userId: string,
    options: { from?: string; joining?: string; removed?: boolean; confirmDelete?: boolean } = {},
  ): Promise<Left | null> {
    // Holding the person makes their own moves happen one after the other. Holding the
    // households, always in the same order, keeps two people from getting in each other's way.
    const [person] = await tx
      .update(users)
      .set({ wasKickedFromHousehold: !!options.removed })
      .where(account(userId))
      .returning({ id: users.id });
    if (!person && !options.from) throw signedOut();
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
    // Whoever has time can do what they had left to do. What is done keeps their name.
    await tx
      .update(chores)
      .set({ assignedTo: null })
      .where(and(eq(chores.householdId, me.householdId), eq(chores.assignedTo, userId), ne(chores.status, "done")));
    return { householdId: me.householdId, stoppedBills: await this.stopBillsWith(tx, me.householdId, userId) };
  }

  /** Bills they pay, or have a set share in, cannot go on without them. An even split can. */
  private async stopBillsWith(tx: Transaction, householdId: string, userId: string): Promise<string[]> {
    const share = tx
      .select({ id: expenseSplits.id })
      .from(expenseSplits)
      .where(and(eq(expenseSplits.expenseId, expenses.id), eq(expenseSplits.userId, userId), gt(expenseSplits.amount, "0")));
    const stopped = await tx
      .update(expenses)
      .set({ nextOn: null, updatedAt: new Date() })
      .where(
        and(
          eq(expenses.householdId, householdId),
          isNotNull(expenses.nextOn),
          or(eq(expenses.paidBy, userId), and(ne(expenses.splitType, "equal"), exists(share))),
        ),
      )
      .returning({ title: expenses.title });
    return stopped.map(({ title }) => title);
  }

  /**
   * Keeps everyone from moving in or out and the clocks from changing until this is saved, and
   * says who lives here. Whoever is saving has to be one of them. The timer is nobody. Take it
   * before any other lock, because moving out holds the household first too.
   */
  private async holdHome(tx: Transaction, householdId: string, userId: string | null, lock: "key share" | "update" = "key share") {
    const [home] = await tx
      .select({ timeZone: households.timeZone })
      .from(households)
      .where(eq(households.id, householdId))
      .for(lock);
    const members = await tx
      .select({ userId: householdMembers.userId, role: householdMembers.role })
      .from(householdMembers)
      .where(eq(householdMembers.householdId, householdId))
      .orderBy(asc(householdMembers.joinedAt), asc(householdMembers.id));
    const ids = members.map((member) => member.userId);
    // They may have moved out since the request came in.
    if (!home || (userId !== null && !ids.includes(userId))) throw new HttpError(404, "No household found");
    return {
      timeZone: home.timeZone,
      members: ids,
      isAdmin: members.some((member) => member.userId === userId && member.role === "admin"),
      requireAll(wanted: (string | null | undefined)[]) {
        if (wanted.some((id) => id && !ids.includes(id))) throw new HttpError(400, "Everyone involved must be in your household");
      },
    };
  }

  /** Saves something for someone who lives here, all of it or nothing. */
  private atHome<T>(householdId: string, userId: string, save: (tx: Transaction, home: Home) => Promise<T>): Promise<T> {
    return db.transaction(async (tx) => save(tx, await this.holdHome(tx, householdId, userId)));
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

  async leaveHousehold(userId: string, confirmDelete?: boolean): Promise<Left | null> {
    return db.transaction((tx) => this.moveOut(tx, userId, { confirmDelete }));
  }

  async removeMember(householdId: string, userId: string): Promise<Left | null> {
    return db.transaction((tx) => this.moveOut(tx, userId, { from: householdId, removed: true }));
  }

  async renameHousehold(id: string, userId: string, name: string): Promise<Household> {
    return this.atHome(id, userId, async (tx) => {
      const [household] = await tx.update(households).set({ name, updatedAt: new Date() }).where(eq(households.id, id)).returning();
      return household;
    });
  }

  /**
   * Clocks at home keep what they show, so 7 PM stays 7 PM and the moment behind it moves.
   * What has happened stays when it was. Bills only have days, and the timer asks for the zone.
   */
  async changeTimeZone(id: string, userId: string, timeZone: string): Promise<Household> {
    return db.transaction(async (tx) => {
      // Held for this alone: whoever is saving something finishes first, and the rest see the new zone.
      const home = await this.holdHome(tx, id, userId, "update");
      if (!home.isAdmin) throw new HttpError(403, "Only household admins can change the time zone");
      const [household] = await tx.update(households).set({ timeZone, updatedAt: new Date() }).where(eq(households.id, id)).returning();
      if (timeZone === home.timeZone) return household;

      const due = (await tx.select().from(chores).where(and(eq(chores.householdId, id), isNotNull(chores.dueDate)))).map((chore) => ({
        ...chore,
        dueDate: sameClock(chore.dueDate!, home.timeZone, timeZone),
        repeatsFrom: chore.repeatsFrom && sameClock(chore.repeatsFrom, home.timeZone, timeZone),
      }));
      const events = (await tx.select().from(calendarEvents).where(eq(calendarEvents.householdId, id))).map((event) =>
        eventOnClock(event, home.timeZone, timeZone),
      );
      // updatedAt stays, because it says whether someone has done something with a chore.
      await tx
        .update(chores)
        .set({ dueDate: sql`moved.first`, repeatsFrom: sql`moved.second` })
        .from(movedRows(due.map((chore) => [chore.id, chore.dueDate, chore.repeatsFrom])))
        .where(sql`${chores.id} = moved.id`);
      await tx
        .update(calendarEvents)
        .set({ startDate: sql`moved.first`, endDate: sql`moved.second` })
        .from(movedRows(events.map((event) => [event.id, event.startDate, event.endDate])))
        .where(sql`${calendarEvents.id} = moved.id`);

      // New ones, so the timer cannot finish an old one that it is sending right now.
      const ours = (table: typeof chores | typeof calendarEvents) => tx.select({ id: table.id }).from(table).where(eq(table.householdId, id));
      await tx.delete(reminders).where(or(inArray(reminders.choreId, ours(chores)), inArray(reminders.eventId, ours(calendarEvents))));
      for (const chore of due) await this.remindOfChore(tx, chore, timeZone);
      for (const event of events) await this.remindOfEvent(tx, event, timeZone);
      return household;
    });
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
  async createChore(householdId: string, userId: string, { timeZone: typedIn, ...typed }: InsertChore): Promise<Chore> {
    return this.atHome(householdId, userId, async (tx, home) => {
      const chore = { ...typed, dueDate: typed.dueDate && sameClock(typed.dueDate, typedIn ?? home.timeZone, home.timeZone) };
      home.requireAll([chore.assignedTo]);
      requireDueDate(chore);
      const isDone = chore.status === "done";
      const [created] = await tx
        .insert(chores)
        .values({ ...chore, householdId, completedAt: isDone ? new Date() : null, repeatsFrom: chore.repeats ? chore.dueDate : null })
        .returning();
      if (isDone) return this.handOnRepeat(tx, created, home.timeZone);
      await this.remindOfChore(tx, created, home.timeZone);
      return created;
    });
  }

  async getChores(householdId: string): Promise<ChoreDetails[]> {
    return db
      .select({ ...getTableColumns(chores), assignedUser: householdUser(users) })
      .from(chores)
      .leftJoin(users, eq(chores.assignedTo, users.id))
      .where(eq(chores.householdId, householdId))
      .orderBy(asc(chores.createdAt));
  }

  async updateChore(
    householdId: string,
    userId: string,
    id: string,
    { timeZone: typedIn, ...updates }: UpdateChore,
  ): Promise<Chore | undefined> {
    return this.atHome(householdId, userId, async (tx, home) => {
      if (updates.dueDate) updates.dueDate = sameClock(updates.dueDate, typedIn ?? home.timeZone, home.timeZone);
      home.requireAll([updates.assignedTo]);
      const mine = and(eq(chores.id, id), eq(chores.householdId, householdId));
      const [before] = await tx.select().from(chores).where(mine).for("update");
      if (!before) return undefined;

      const next = { ...before, ...updates, updatedAt: new Date() };
      requireDueDate(next);
      if (updates.repeats !== undefined || updates.dueDate !== undefined) next.repeatsFrom = next.repeats ? next.dueDate : null;
      const [wasDone, isDone] = [before.status === "done", next.status === "done"];
      if (isDone && !wasDone) next.completedAt = new Date();
      if (wasDone && !isDone) {
        next.completedAt = null;
        if (next.assignedTo && !home.members.includes(next.assignedTo)) next.assignedTo = null; // moved out since
        // The one that came after it goes again, unless someone has done something with it.
        const [undone] = await tx
          .delete(chores)
          .where(and(eq(chores.previousId, id), eq(chores.updatedAt, chores.createdAt)))
          .returning();
        if (undone && updates.repeats === undefined) Object.assign(next, { repeats: undone.repeats, repeatsFrom: undone.repeatsFrom });
      }

      const [updated] = await tx.update(chores).set(next).where(mine).returning();
      if (wasDone !== isDone || updates.dueDate !== undefined || updates.reminder !== undefined) {
        await tx.delete(reminders).where(eq(reminders.choreId, id));
        await this.remindOfChore(tx, updated, home.timeZone);
      }
      return isDone && !wasDone ? this.handOnRepeat(tx, updated, home.timeZone) : updated;
    });
  }

  /** Once a chore is done, the next one of its series appears. */
  private async handOnRepeat(tx: Transaction, done: Chore, timeZone: string): Promise<Chore> {
    if (!done.repeats || !done.repeatsFrom || !done.dueDate) return done;
    const { title, description, assignedTo, priority, category, estimatedDuration, notes, subtasks, reminder, repeats, repeatsFrom } = done;
    const [next] = await tx
      .insert(chores)
      .values({
        title, description, assignedTo, priority, category, estimatedDuration, notes, subtasks, reminder, repeats, repeatsFrom,
        householdId: done.householdId,
        previousId: done.id,
        dueDate: nextDueDate(repeatsFrom, repeats, done.dueDate, new Date(), timeZone),
      })
      .returning();
    await this.remindOfChore(tx, next, timeZone);
    const [ended] = await tx.update(chores).set({ repeats: null, repeatsFrom: null }).where(eq(chores.id, done.id)).returning();
    return ended;
  }

  async deleteChore(householdId: string, userId: string, id: string): Promise<boolean> {
    return this.atHome(householdId, userId, async (tx) => {
      const deleted = await tx
        .delete(chores)
        .where(and(eq(chores.id, id), eq(chores.householdId, householdId)))
        .returning({ id: chores.id });
      return deleted.length > 0;
    });
  }

  // Expenses
  /** Saving the same bill again returns the first one, so a lost answer never bills people twice. */
  async createExpense(
    householdId: string,
    userId: string,
    expense: InsertExpense,
    splits: InsertExpenseSplit[],
  ): Promise<{ expense: Expense; isNew: boolean }> {
    return this.atHome(householdId, userId, async (tx, home) => {
      const { repeats, date } = expense;
      const [created] = await tx
        .insert(expenses)
        .values({
          ...expense,
          householdId,
          createdBy: userId,
          repeatsFrom: repeats ? date : null,
          nextOn: repeats ? nextBillDate(date, repeats, dayOf(new Date(), home.timeZone)) : null,
        })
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

      const allLiveHere = splits.every((split) => home.members.includes(split.userId));
      if (expense.splitType === "equal" && !(allLiveHere && splits.length === home.members.length)) {
        throw new HttpError(409, "Someone joined or left. Check the shares and save again.");
      }
      home.requireAll([expense.paidBy, ...splits.map((split) => split.userId)]);
      await tx.insert(expenseSplits).values(splits.map((split) => ({ ...split, expenseId: created.id })));
      return { expense: created, isNew: true };
    });
  }

  /** Whether the next bill of a series should be there by now. It comes in the morning of its day. */
  private isBillDue = ({ nextOn, timeZone }: { nextOn: string | null; timeZone: string }, now: Date) =>
    nextOn !== null && momentAt({ date: nextOn, time: MORNING }, timeZone) <= now;

  async dueBills(now: Date): Promise<string[]> {
    // It can be a day later somewhere than it is here.
    const soon = await db
      .select({ id: expenses.id, nextOn: expenses.nextOn, timeZone: households.timeZone })
      .from(expenses)
      .innerJoin(households, eq(expenses.householdId, households.id))
      .where(lte(expenses.nextOn, addDays(dayOf(now, "UTC"), 1)));
    return soon.filter((bill) => this.isBillDue(bill, now)).map(({ id }) => id);
  }

  /**
   * Adds the bill that follows this one, and hands the repeat on to it. Both happen or
   * neither does, so however many servers try, or stop halfway, it is there once.
   */
  async addNextBill(id: string, now: Date): Promise<Expense | null> {
    return db.transaction(async (tx) => {
      const [bill] = await tx.select({ householdId: expenses.householdId }).from(expenses).where(eq(expenses.id, id));
      if (!bill) return null;
      const { members, timeZone } = await this.holdHome(tx, bill.householdId, null);
      const [last] = await tx.select().from(expenses).where(eq(expenses.id, id)).for("update");
      if (!last?.nextOn || !last.repeats || !last.repeatsFrom || !this.isBillDue({ ...last, timeZone }, now)) return null;

      await tx.update(expenses).set({ repeats: null, repeatsFrom: null, nextOn: null }).where(eq(expenses.id, id));
      const [next] = await tx
        .insert(expenses)
        .values({
          ...last,
          id: crypto.randomUUID(),
          date: last.nextOn,
          nextOn: nextDateAfter(last.repeatsFrom, last.repeats, last.nextOn),
          createdAt: undefined,
          updatedAt: undefined,
        })
        .returning();
      const shares =
        last.splitType === "equal"
          ? splitEvenly(toCents(last.amount), members.length).map((cents, i) => ({ userId: members[i], amount: formatCents(cents) }))
          : await tx
              .select({ userId: expenseSplits.userId, amount: expenseSplits.amount })
              .from(expenseSplits)
              .where(and(eq(expenseSplits.expenseId, id), gt(expenseSplits.amount, "0")));
      await tx.insert(expenseSplits).values(shares.map((share) => ({ ...share, expenseId: next.id })));
      return next;
    });
  }

  /** Undefined when there is no such bill. Says so when it was not repeating any more. */
  async stopRepeatingBill(householdId: string, userId: string, id: string): Promise<Expense | undefined> {
    return this.atHome(householdId, userId, async (tx) => {
      const mine = and(eq(expenses.id, id), eq(expenses.householdId, householdId));
      const [stopped] = await tx
        .update(expenses)
        .set({ repeats: null, repeatsFrom: null, nextOn: null, updatedAt: new Date() })
        .where(and(mine, isNotNull(expenses.repeats)))
        .returning();
      if (stopped) return stopped;
      const [bill] = await tx.select({ id: expenses.id }).from(expenses).where(mine);
      if (bill) throw new HttpError(409, "This bill does not repeat any more. If a newer one was just added, stop it there.");
      return undefined;
    });
  }

  getExpenses(householdId: string): Promise<ExpenseDetails[]> {
    return this.expensesWhere(eq(expenses.householdId, householdId));
  }

  /** What is still open between someone and each other person, in every home they have lived in. */
  async getDebts(userId: string): Promise<Debt[]> {
    const share = db
      .select({ id: expenseSplits.id })
      .from(expenseSplits)
      .where(and(eq(expenseSplits.expenseId, expenses.id), eq(expenseSplits.userId, userId)));
    const bills = await this.expensesWhere(or(eq(expenses.paidBy, userId), exists(share)));
    const debts = debtsFor(bills, userId);
    if (debts.length === 0) return [];
    const people = await db.select(publicUser(users)).from(users).where(inArray(users.id, debts.map((debt) => debt.userId)));
    return debts.map(({ userId: id, ...debt }) => ({ ...debt, user: people.find((person) => person.id === id)! }));
  }

  private async expensesWhere(condition: SQL | undefined): Promise<ExpenseDetails[]> {
    const rows = await db
      .select({ ...getTableColumns(expenses), paidByUser: householdUser(users) })
      .from(expenses)
      .innerJoin(users, eq(expenses.paidBy, users.id))
      .where(condition)
      .orderBy(desc(expenses.createdAt));
    if (rows.length === 0) return [];

    const splits = await db
      .select({ ...getTableColumns(expenseSplits), user: householdUser(users) })
      .from(expenseSplits)
      .innerJoin(users, eq(expenseSplits.userId, users.id))
      .where(inArray(expenseSplits.expenseId, rows.map((row) => row.id)));
    return rows.map((row) => ({ ...row, splits: splits.filter((split) => split.expenseId === row.id) }));
  }

  async updateExpenseSplit(householdId: string, userId: string, id: string, settled: boolean): Promise<ExpenseSplit | undefined> {
    return this.atHome(householdId, userId, async (tx) => {
      const ids = tx.select({ id: expenses.id }).from(expenses).where(eq(expenses.householdId, householdId));
      const [updated] = await tx
        .update(expenseSplits)
        .set({ settled, settledAt: settled ? new Date() : null })
        .where(and(eq(expenseSplits.id, id), inArray(expenseSplits.expenseId, ids)))
        .returning();
      return updated;
    });
  }

  async deleteExpense(householdId: string, userId: string, id: string): Promise<boolean> {
    return this.atHome(householdId, userId, async (tx) => {
      const [expense] = await tx
        .select({ id: expenses.id })
        .from(expenses)
        .where(and(eq(expenses.id, id), eq(expenses.householdId, householdId)))
        .for("update"); // Either the next bill is added first, or it never is.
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
  async createCalendarEvent(
    householdId: string,
    userId: string,
    { timeZone: typedIn, ...typed }: InsertCalendarEvent,
  ): Promise<CalendarEvent> {
    return this.atHome(householdId, userId, async (tx, home) => {
      const event = eventOnClock(typed, typedIn ?? home.timeZone, home.timeZone);
      home.requireAll(event.attendees ?? []);
      if (outlastsRepeat(event, home.timeZone)) throw new HttpError(400, "It is still going on when it starts again");
      const [created] = await tx.insert(calendarEvents).values({ ...event, householdId, createdBy: userId }).returning();
      await this.remindOfEvent(tx, created, home.timeZone);
      return created;
    });
  }

  async getCalendarEvents(householdId: string): Promise<CalendarEventDetails[]> {
    return db
      .select({ ...getTableColumns(calendarEvents), creator: householdUser(users) })
      .from(calendarEvents)
      .innerJoin(users, eq(calendarEvents.createdBy, users.id))
      .where(eq(calendarEvents.householdId, householdId))
      .orderBy(asc(calendarEvents.startDate));
  }

  async deleteCalendarEvent(householdId: string, userId: string, id: string): Promise<boolean> {
    return this.atHome(householdId, userId, async (tx) => {
      const deleted = await tx
        .delete(calendarEvents)
        .where(and(eq(calendarEvents.id, id), eq(calendarEvents.householdId, householdId)))
        .returning({ id: calendarEvents.id });
      return deleted.length > 0;
    });
  }

  // Reminders
  private async remindOfChore(tx: Transaction, chore: Chore, timeZone: string): Promise<void> {
    if (chore.status === "done") return;
    const due = chore.dueDate && choreMoment(chore.dueDate, timeZone);
    await this.setReminder(tx, { choreId: chore.id }, chore.reminder, (after) => (due && due > after ? due : null), timeZone);
  }

  private async remindOfEvent(tx: Transaction, event: CalendarEvent, timeZone: string): Promise<void> {
    await this.setReminder(tx, { eventId: event.id }, event.reminder, (after) => nextEventMoment(event, after, timeZone), timeZone);
  }

  /** Saves the first reminder that is still to come. One whose moment has passed already is not sent. */
  private async setReminder(
    tx: Transaction,
    about: { choreId: string } | { eventId: string },
    reminder: Reminder | null,
    nextTime: (after: Date) => Date | null,
    timeZone: string,
  ): Promise<void> {
    if (!reminder) return;
    const now = new Date();
    let startsAt = nextTime(now);
    while (startsAt && reminderMoment(startsAt, reminder, timeZone) <= now) startsAt = nextTime(startsAt);
    if (startsAt) await tx.insert(reminders).values({ ...about, startsAt, sendAt: reminderMoment(startsAt, reminder, timeZone) });
  }

  async dueReminders(now: Date): Promise<string[]> {
    const due = await db.select({ id: reminders.id }).from(reminders).where(lte(reminders.sendAt, now)).orderBy(asc(reminders.sendAt));
    return due.map(({ id }) => id);
  }

  /**
   * Takes a reminder by moving it five minutes ahead, which only one server can do. If
   * that server stops before finishReminder, it is due again after those five minutes.
   */
  async takeReminder(id: string, now: Date): Promise<DueReminder | null> {
    const takenUntil = new Date(now.getTime() + 5 * 60_000);
    const [taken] = await db
      .update(reminders)
      .set({ sendAt: takenUntil })
      .where(and(eq(reminders.id, id), lte(reminders.sendAt, now)))
      .returning();
    if (!taken) return null;
    const [found] = await db
      .select({ chore: chores, event: calendarEvents, timeZone: households.timeZone })
      .from(reminders)
      .leftJoin(chores, eq(reminders.choreId, chores.id))
      .leftJoin(calendarEvents, eq(reminders.eventId, calendarEvents.id))
      .innerJoin(households, or(eq(chores.householdId, households.id), eq(calendarEvents.householdId, households.id)))
      .where(eq(reminders.id, id));
    const item = found?.chore ?? found?.event;
    if (!item) return null; // deleted just now
    const { chore, event, timeZone } = found;
    return {
      id, takenUntil, timeZone, startsAt: taken.startsAt, itemId: item.id, title: item.title, householdId: item.householdId,
      kind: chore ? "chore" : "calendar",
      hasTime: chore ? chore.dueDate!.getTime() === taken.startsAt.getTime() : !event!.allDay,
      userIds: chore
        ? chore.assignedTo && [chore.assignedTo]
        : event!.attendees?.length ? [event!.createdBy, ...event!.attendees] : null,
    } as DueReminder;
  }

  /** Moves a repeating event on to its next reminder, and forgets any other. */
  async finishReminder({ id, takenUntil, startsAt, itemId, kind, timeZone }: DueReminder, now: Date): Promise<void> {
    const mine = and(eq(reminders.id, id), eq(reminders.sendAt, takenUntil));
    const [event] = kind === "calendar" ? await db.select().from(calendarEvents).where(eq(calendarEvents.id, itemId)) : [];
    const next = event && nextEventMoment(event, startsAt > now ? startsAt : now, timeZone);
    if (!next) await db.delete(reminders).where(mine);
    else await db.update(reminders).set({ startsAt: next, sendAt: reminderMoment(next, event.reminder!, timeZone) }).where(mine);
  }

  // Messages
  async createMessage(householdId: string, userId: string, content: string): Promise<MessageDetails> {
    return this.atHome(householdId, userId, async (tx) => {
      const [created] = await tx.insert(messages).values({ content, householdId, userId }).returning();
      const [user] = await tx.select(householdUser(users)).from(users).where(eq(users.id, userId));
      return { ...created, user };
    });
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
      await this.holdAccount(tx, userId);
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
    return db.transaction((tx) => this.removeListings(tx, and(eq(roommateListings.id, id), eq(roommateListings.createdBy, userId))));
  }

  /** The photos go with them. Says whether there were any. */
  private async removeListings(tx: Transaction, condition: SQL | undefined): Promise<boolean> {
    const deleted = await tx.delete(roommateListings).where(condition).returning({ featured: roommateListings.featured });
    if (deleted.some((listing) => listing.featured)) {
      const newest = tx
        .select({ id: roommateListings.id })
        .from(roommateListings)
        .where(eq(roommateListings.isActive, true))
        .orderBy(desc(roommateListings.createdAt))
        .limit(1);
      await tx.update(roommateListings).set({ featured: true }).where(eq(roommateListings.id, newest));
    }
    return deleted.length > 0;
  }

  // Push subscriptions
  async savePushSubscription(userId: string, { endpoint, keys, kinds }: InsertPushSubscription): Promise<void> {
    const device = { userId, p256dhKey: keys.p256dh, authKey: keys.auth, kinds, isActive: true };
    await db.transaction(async (tx) => {
      await this.holdAccount(tx, userId);
      await tx
        .insert(pushSubscriptions)
        .values({ endpoint, ...device })
        .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: device });
    });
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

/** Two moments for each of many rows, to save in one go and not hold the home for long. */
function movedRows(rows: [id: string, first: Date, second: Date | null][]) {
  const json = JSON.stringify(rows.map(([id, first, second]) => ({ id, first, second })));
  return sql`json_to_recordset(${json}::json) as moved(id uuid, first timestamptz, second timestamptz)`;
}

function requireDueDate({ repeats, reminder, dueDate }: { repeats?: unknown; reminder?: unknown; dueDate?: Date | null }) {
  if ((repeats || reminder) && !dueDate) throw new HttpError(400, "Choose a due date first");
}

export const storage = new DatabaseStorage();
