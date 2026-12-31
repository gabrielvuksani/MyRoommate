import { createHash } from "crypto";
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
  roommateListings,
  listingPhotos,
  pushSubscriptions,
  passwordResets,
  reminders,
  sessions,
  unusedPhotos,
  usedDrafts,
  type Account,
  type NewAccount,
  type UpdateUser,
  type Household,
  type InsertHousehold,
  type MoveRequest,
  type DeleteAccountRequest,
  type DeleteExpenseRequest,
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
  type ListingDetails,
  type InsertRoommateListing,
  type PushSubscriptionRow,
  type InsertPushSubscription,
  type Debt,
} from "@shared/schema";
import {
  addDays, dayOf, eventOnClock, momentAt, momentOf, MORNING, nextBillDate, nextDateAfter, nextDueDate, nextEventMoment,
  outlastsRepeat, reminderMoment, sameClock, wallTime, type Reminder,
} from "@shared/dates";
import { debtsFor, formatCents, owedOn, sameDebts, showMoney, splitEvenly, toCents, totalsFor, type OpenWith } from "@shared/money";
import { and, asc, desc, eq, exists, getTableColumns, gt, inArray, isNotNull, isNull, lte, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { customAlphabet } from "nanoid";
import { db } from "./db";
import { changedMeanwhile, HttpError } from "./errors";
import type { Sent } from "./push";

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
/** For what a household shares. It stays when someone deletes their account, and then says so. */
const sharedUser = (table: typeof users) => ({ ...publicUser(table), hasLeftApp: sql<boolean>`${isNull(table.email)}` });

// A deleted account keeps its row, so anything done as that person has to ask for this.
const account = (id: string) => and(eq(users.id, id), isNotNull(users.email));
const signedOut = () => new HttpError(401, "Please sign in again");
const adminOnly = (what: string) => new HttpError(409, `Only an admin can ${what}. Have a look at who is the admin now.`);
const longestFirst = [asc(householdMembers.joinedAt), asc(householdMembers.id)];

/** A move as someone was asked about it. */
interface Move extends MoveRequest {
  /** The home on the screen, or null for none. */
  home: string | null;
  joining?: string;
}

/** A move that can go ahead: everything is locked and checked. */
interface StartedMove {
  userId: string;
  home: string | null;
  /** The people who stay, longest first. */
  others: string[];
  admins: string[];
  addedBills: Expense[];
}

/** What a move changed for other people. */
export interface Moved {
  /** The household they left, if anyone is still there. */
  from: string | null;
  /** The bills that cannot repeat without them. */
  stoppedBills: Pick<Expense, "id" | "title">[];
  /** Bills that were due already, at either home. */
  addedBills: Expense[];
}

export interface DueReminder {
  id: string;
  /** Until when it is ours to send. */
  takenUntil: Date;
  startsAt: Date;
  kind: "chore" | "calendar";
  itemId: string;
  title: string;
  allDay: boolean;
  householdId: string;
  timeZone: string;
  /** The people it is for, or null for everyone at home. */
  userIds: string[] | null;
  /** When it first came due. */
  dueSince: Date;
  /** The devices that have it already. */
  sentTo: string[];
}

/** Whether a listing is the newest one of all. Two from the same moment go by their id, so it is always one. */
const newest = alias(roommateListings, "newest");
const isNewest = sql<boolean>`(${roommateListings.id} = (
  select ${newest.id} from ${roommateListings} as newest order by ${newest.createdAt} desc, ${newest.id} desc limit 1
))`;

/** Devices that get notifications, for each person. */
const MAX_DEVICES = 10;
/** Long enough for any upload to be over. */
const UPLOAD_TIME = 60 * 60_000;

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

  async updateUser(id: string, updates: UpdateUser): Promise<Account | undefined> {
    const [user] = await db.update(users).set(updates).where(account(id)).returning();
    return user as Account | undefined;
  }

  // Profile photos. Whatever is uploaded is written down first, and crossed off once someone uses it.
  // So whichever step fails, the timer finds the photo and removes it.
  async photoIsComing(url: string): Promise<void> {
    await db.insert(unusedPhotos).values({ url, removeAfter: new Date(Date.now() + UPLOAD_TIME) });
  }

  /**
   * Sets someone's photo, or takes away the one they were asked about, and writes down the one before it.
   * Undefined when there is no such account.
   */
  async setProfilePhoto(id: string, url: string | null, asked?: string): Promise<Account | undefined> {
    return db.transaction(async (tx) => {
      const [before] = await tx.select({ photo: users.profileImageUrl }).from(users).where(account(id)).for("no key update");
      if (!before) return undefined;
      if (asked !== undefined && asked !== before.photo) throw new HttpError(409, "Your photo has changed since you opened this. Have a look and try again.");
      if (url) await tx.delete(unusedPhotos).where(eq(unusedPhotos.url, url));
      await this.dropPhoto(tx, before.photo);
      const [user] = await tx.update(users).set({ profileImageUrl: url }).where(eq(users.id, id)).returning();
      return user as Account;
    });
  }

  private async dropPhoto(tx: Transaction, url: string | null): Promise<void> {
    if (url) await tx.insert(unusedPhotos).values({ url, removeAfter: new Date() });
  }

  async photosToRemove(now: Date): Promise<string[]> {
    return (await db.select().from(unusedPhotos).where(lte(unusedPhotos.removeAfter, now))).map(({ url }) => url);
  }

  async photoRemoved(url: string): Promise<void> {
    await db.delete(unusedPhotos).where(eq(unusedPhotos.url, url));
  }

  /**
   * Keeps an account from being deleted until something new for it is saved. "no key update" also makes such saves
   * wait for each other. "update" would even stop a message or a bill that only names this person, and two of those
   * waits can hold each other up for ever, so only deleting an account does that, once its home is held.
   */
  private async holdAccount(tx: Transaction, id: string, lock: "key share" | "no key update" = "key share"): Promise<void> {
    const [user] = await tx.select({ id: users.id }).from(users).where(account(id)).for(lock);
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
      await tx.select({ id: users.id }).from(users).where(eq(users.id, link.userId)).for("no key update");
      const [taken] = await tx
        .delete(passwordResets)
        .where(and(eq(passwordResets.tokenHash, tokenHash), gt(passwordResets.expiresAt, new Date())))
        .returning();
      if (!taken) return undefined;
      const [user] = await tx.update(users).set({ password }).where(account(link.userId)).returning();
      await this.endSessions(tx, link.userId);
      return user as Account;
    });
  }

  /** Signs someone out on every device. Those devices get no more notifications either. */
  private async endSessions(tx: Transaction, userId: string): Promise<void> {
    await tx.delete(sessions).where(sql`${sessions.sess} -> 'passport' ->> 'user' = ${userId}`);
    await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  }

  /**
   * Removes everything about someone except their part in what the household shares. If something else is owed by
   * now than they were shown, they stay, and so do the bills that were due and are part of it.
   */
  async deleteAccount({ id: userId, password }: Pick<Account, "id" | "password">, move: Move, shown: DeleteAccountRequest["debts"]): Promise<{ moved: Moved | null; addedBills: Expense[] }> {
    return db.transaction(async (tx) => {
      const started = await this.startMove(tx, move, userId);
      // A new password signs everyone out, also someone who is just doing this with the old one.
      const [now] = await tx.select({ password: users.password }).from(users).where(eq(users.id, userId));
      if (now.password !== password) throw signedOut();
      const { addedBills } = started;
      if (!sameDebts(shown, await this.debtsOf(userId, tx))) return { moved: null, addedBills }; // An error would take those bills back.
      const moved = await this.finishMove(tx, started);
      // Held only now, because a bill being saved at home may still be waiting for this person.
      const [{ photo }] = await tx.select({ photo: users.profileImageUrl }).from(users).where(eq(users.id, userId)).for("update");
      await this.dropPhoto(tx, photo);
      await this.removeListings(tx, eq(roommateListings.createdBy, userId));
      await tx.delete(passwordResets).where(eq(passwordResets.userId, userId));
      await this.endSessions(tx, userId);
      await tx
        .update(users)
        .set({
          firstName: "Former member", lastName: null, email: null, password: null,
          profileImageUrl: null, profileColor: null, wasKickedFromHousehold: false,
        })
        .where(eq(users.id, userId));
      return { moved, addedBills };
    });
  }

  async clearKickedFlag(id: string): Promise<void> {
    await db.update(users).set({ wasKickedFromHousehold: false }).where(eq(users.id, id));
  }

  // Households
  /** The one way out of a household: leaving, moving, being removed, and closing an account. Call it inside a transaction. */
  private async moveOut(tx: Transaction, userId: string, move: Move): Promise<Moved> {
    return this.finishMove(tx, await this.startMove(tx, move, userId));
  }

  /**
   * Checks what someone was asked, after the locks, because it may have changed while they were looking at the
   * question. Then adds the bills that are due already, while everyone they are for still lives there. An admin
   * who removes someone else is asked about that person only, and says nothing about who is the last one.
   */
  private async startMove(tx: Transaction, { home, joining, isLastOne }: Move, userId: string, by = userId): Promise<StartedMove> {
    // Holding the person makes their own moves happen one after the other. Holding the
    // households, always in the same order, keeps two people from getting in each other's way.
    const [person] = await tx.select({ id: users.id }).from(users).where(account(userId)).for("no key update");
    if (!person && by === userId) throw signedOut();
    const ids = [home, joining].filter((id) => id != null);
    if (ids.length > 0) await tx.select({ id: households.id }).from(households).where(inArray(households.id, ids)).orderBy(households.id).for("update");

    if (home === null) {
      const [elsewhere] = await tx.select().from(householdMembers).where(eq(householdMembers.userId, userId));
      if (elsewhere) throw changedMeanwhile();
      return { userId, home, others: [], admins: [], addedBills: [] };
    }
    const { members, admins } = await this.holdHome(tx, home, by, "update");
    if (!members.includes(userId)) throw changedMeanwhile();
    if (by !== userId && !admins.includes(by)) throw adminOnly("remove members");
    if (home === joining) throw new HttpError(400, "You are already a member of this household");

    const others = members.filter((member) => member !== userId);
    if (by === userId && isLastOne !== (others.length === 0)) {
      throw new HttpError(409, isLastOne
        ? "You are not the last one here any more, so the household would stay. Have a look and try again."
        : "You are the last one here. Leaving deletes the household and everything in it.");
    }
    return { userId, home, others, admins, addedBills: await this.addDueBills(tx, home) };
  }

  private async finishMove(tx: Transaction, { userId, home, others, admins, addedBills }: StartedMove, isRemoved = false): Promise<Moved> {
    await tx.update(users).set({ wasKickedFromHousehold: isRemoved }).where(eq(users.id, userId));
    const moved: Moved = { from: null, stoppedBills: [], addedBills: [] };
    if (home === null) return moved;
    const [longest] = others;
    if (!longest) {
      await this.wipeHousehold(tx, home);
      return moved;
    }
    Object.assign(moved, { from: home, addedBills });
    await tx.delete(householdMembers).where(eq(householdMembers.userId, userId));
    if (admins.every((admin) => admin === userId)) {
      await tx.update(householdMembers).set({ role: "admin" }).where(eq(householdMembers.userId, longest));
    }
    // A new code, so nobody walks back in with the old one.
    await tx.update(households).set({ inviteCode: newInviteCode() }).where(eq(households.id, home));
    // Whoever has time can do what they had left to do. What is done keeps their name.
    await tx
      .update(chores)
      .set({ assignedTo: null })
      .where(and(eq(chores.householdId, home), eq(chores.assignedTo, userId), ne(chores.status, "done")));
    moved.stoppedBills = await this.stopBillsWith(tx, home, userId);
    return moved;
  }

  /** Bills they pay, or have a set share in, cannot go on without them. An even split can. */
  private async stopBillsWith(tx: Transaction, householdId: string, userId: string): Promise<Moved["stoppedBills"]> {
    const share = tx
      .select({ id: expenseSplits.id })
      .from(expenseSplits)
      .where(and(eq(expenseSplits.expenseId, expenses.id), eq(expenseSplits.userId, userId), gt(expenseSplits.amount, "0")));
    return tx
      .update(expenses)
      .set({ nextOn: null })
      .where(
        and(
          eq(expenses.householdId, householdId),
          isNotNull(expenses.nextOn),
          or(eq(expenses.paidBy, userId), and(ne(expenses.splitType, "equal"), exists(share))),
        ),
      )
      .returning({ id: expenses.id, title: expenses.title });
  }

  /**
   * Keeps everyone from moving in or out and the clocks from changing until this is saved, and
   * says who lives here, longest first. Whoever is saving has to be one of them. The timer is
   * nobody. Take it before any other lock, because moving out holds the household first too.
   */
  private async holdHome(tx: Transaction, householdId: string, userId: string | null, lock: "key share" | "update" = "key share") {
    const [home] = await tx
      .select({ timeZone: households.timeZone })
      .from(households)
      .where(eq(households.id, householdId))
      .for(lock);
    const rows = await tx
      .select({ userId: householdMembers.userId, role: householdMembers.role })
      .from(householdMembers)
      .where(eq(householdMembers.householdId, householdId))
      .orderBy(...longestFirst);
    const members = rows.map((member) => member.userId);
    // They may have moved out since the request came in.
    if (!home || (userId !== null && !members.includes(userId))) throw changedMeanwhile();
    return {
      timeZone: home.timeZone,
      members,
      admins: rows.filter(({ role }) => role === "admin").map((member) => member.userId),
      requireAll(wanted: (string | null | undefined)[]) {
        if (wanted.some((id) => id && !members.includes(id))) throw new HttpError(400, "Everyone involved must be in your household");
      },
    };
  }

  /** Saves something for someone who lives here, all of it or nothing. */
  private atHome<T>(householdId: string, userId: string, save: (tx: Transaction, home: Home) => Promise<T>): Promise<T> {
    return db.transaction(async (tx) => save(tx, await this.holdHome(tx, householdId, userId)));
  }

  /**
   * Uses up a draft, in the same step that saves what it makes. Undefined the first time. When the same one comes
   * again, that is what it made, as it is now. If that is not what they sent, or it is gone, they are told.
   */
  private async useDraft<T>(
    tx: Transaction,
    draft: typeof usedDrafts.$inferInsert,
    find: () => Promise<T[]>,
    written: (made: T) => string,
  ): Promise<T | undefined> {
    const [isNew] = await tx.insert(usedDrafts).values(draft).onConflictDoNothing().returning();
    if (isNew) return undefined;
    const [first] = await tx
      .select()
      .from(usedDrafts)
      .where(and(eq(usedDrafts.id, draft.id), eq(usedDrafts.householdId, draft.householdId), eq(usedDrafts.userId, draft.userId)));
    if (!first) throw notSaved();
    const [made] = await find();
    if (!made) throw new HttpError(409, "This was saved already, and has been deleted since. If you still need it, go back and add a new one.");
    if (first.content !== draft.content) {
      throw new HttpError(409, `This was saved already, as ${written(made)}. Your changes were not. To make them, delete that one, go back and add a new one.`);
    }
    return made;
  }

  async createHousehold(household: InsertHousehold, userId: string, move: Move) {
    return db.transaction(async (tx) => {
      const moved = await this.moveOut(tx, userId, move);
      const [created] = await tx.insert(households).values({ ...household, inviteCode: newInviteCode() }).returning();
      await tx.insert(householdMembers).values({ householdId: created.id, userId, role: "admin" });
      return { household: created, moved };
    });
  }

  async joinHousehold(inviteCode: string, userId: string, move: Move) {
    return db.transaction(async (tx) => {
      const byCode = tx.select().from(households).where(eq(households.inviteCode, inviteCode));
      const [target] = await byCode;
      if (!target) throw new HttpError(404, "Invalid invite code");
      const moved = await this.moveOut(tx, userId, { ...move, joining: target.id });
      // The code may have changed while waiting for someone else to leave.
      const [household] = await byCode;
      if (!household) throw new HttpError(404, "Invalid invite code");
      moved.addedBills.push(...(await this.addDueBills(tx, household.id))); // for the people who lived there until now
      await tx.insert(householdMembers).values({ householdId: household.id, userId });
      return { household, moved };
    });
  }

  async leaveHousehold(userId: string, move: Move): Promise<Moved> {
    return db.transaction((tx) => this.moveOut(tx, userId, move));
  }

  async removeMember(home: string, adminId: string, userId: string): Promise<Moved> {
    return db.transaction(async (tx) => this.finishMove(tx, await this.startMove(tx, { home, isLastOne: false }, userId, adminId), true));
  }

  async renameHousehold(id: string, userId: string, name: string): Promise<Household> {
    return this.atHome(id, userId, async (tx) => {
      const [household] = await tx.update(households).set({ name }).where(eq(households.id, id)).returning();
      return household;
    });
  }

  /**
   * Clocks at home keep what they show, so 7 PM stays 7 PM and the moment behind it moves.
   * What has happened stays when it was. Bills only have days: those due by the old clock are
   * added first, and the rest go by the new one.
   */
  async changeTimeZone(id: string, userId: string, timeZone: string): Promise<{ household: Household; addedBills: Expense[] }> {
    return db.transaction(async (tx) => {
      // Held for this alone: whoever is saving something finishes first, and the rest see the new zone.
      const home = await this.holdHome(tx, id, userId, "update");
      if (!home.admins.includes(userId)) throw new HttpError(403, "Only household admins can change the time zone");
      const addedBills = await this.addDueBills(tx, id);
      const [household] = await tx.update(households).set({ timeZone }).where(eq(households.id, id)).returning();
      if (timeZone === home.timeZone) return { household, addedBills };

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
      return { household, addedBills };
    });
  }

  async getHouseholdMembers(householdId: string): Promise<HouseholdDetails["members"]> {
    return db
      .select({ ...getTableColumns(householdMembers), user: { ...publicUser(users), email: users.email } })
      .from(householdMembers)
      .innerJoin(users, eq(householdMembers.userId, users.id))
      .where(eq(householdMembers.householdId, householdId))
      .orderBy(...longestFirst);
  }

  async getUserHousehold(userId: string): Promise<(HouseholdMember & { household: Household }) | undefined> {
    const [membership] = await db
      .select({ ...getTableColumns(householdMembers), household: households })
      .from(householdMembers)
      .innerJoin(households, eq(householdMembers.householdId, households.id))
      .where(eq(householdMembers.userId, userId));
    return membership;
  }

  /** Says who lived there, down to someone who had only just joined. */
  async deleteHousehold(home: string, userId: string): Promise<string[]> {
    return db.transaction(async (tx) => {
      const { members, admins } = await this.holdHome(tx, home, userId, "update");
      if (!admins.includes(userId)) throw adminOnly("delete the household");
      await this.wipeHousehold(tx, home);
      return members;
    });
  }

  /** Hold the household for "update" first. */
  private async wipeHousehold(tx: Transaction, householdId: string): Promise<void> {
    const ids = tx.select({ id: expenses.id }).from(expenses).where(eq(expenses.householdId, householdId));
    await tx.delete(expenseSplits).where(inArray(expenseSplits.expenseId, ids));
    await tx.delete(messages).where(eq(messages.householdId, householdId));
    await tx.delete(expenses).where(eq(expenses.householdId, householdId));
    await tx.delete(chores).where(eq(chores.householdId, householdId));
    await tx.delete(calendarEvents).where(eq(calendarEvents.householdId, householdId));
    await tx.delete(usedDrafts).where(eq(usedDrafts.householdId, householdId));
    await tx.delete(householdMembers).where(eq(householdMembers.householdId, householdId));
    await tx.delete(households).where(eq(households.id, householdId));
  }

  // Chores
  async createChore(
    householdId: string,
    userId: string,
    { timeZone: typedIn, ...typed }: InsertChore,
  ): Promise<{ chore: Chore; isNew: boolean }> {
    return this.atHome(householdId, userId, async (tx, home) => {
      const zone = typedIn ?? home.timeZone;
      const chore = { ...typed, dueDate: typed.dueDate && sameClock(typed.dueDate, zone, home.timeZone) };
      const before = await this.useDraft(
        tx,
        { id: chore.id, householdId, userId, content: fingerprint({ ...typed, dueDate: typed.dueDate && wallTime(typed.dueDate, zone) }) },
        () => tx.select().from(chores).where(and(eq(chores.id, chore.id), eq(chores.householdId, householdId))),
        ({ title }) => `“${title}”`,
      );
      if (before) return { chore: before, isNew: false };
      home.requireAll([chore.assignedTo]);
      requireDueDate(chore);
      const isDone = chore.status === "done";
      const [created] = await tx
        .insert(chores)
        .values({
          ...chore,
          householdId,
          completedAt: isDone ? new Date() : null,
          completedBy: isDone ? userId : null,
          repeatsFrom: chore.repeats ? chore.dueDate : null,
        })
        .onConflictDoNothing({ target: chores.id })
        .returning();
      if (!created) throw notSaved(); // the id of one that came by itself
      if (isDone) return { chore: await this.handOnRepeat(tx, created, home.timeZone), isNew: true };
      await this.remindOfChore(tx, created, home.timeZone);
      return { chore: created, isNew: true };
    });
  }

  async getChores(householdId: string): Promise<ChoreDetails[]> {
    const doer = alias(users, "doer");
    return db
      .select({ ...getTableColumns(chores), assignedUser: sharedUser(users), completedByUser: sharedUser(doer as unknown as typeof users) })
      .from(chores)
      .leftJoin(users, eq(chores.assignedTo, users.id))
      .leftJoin(doer, eq(chores.completedBy, doer.id))
      .where(eq(chores.householdId, householdId))
      .orderBy(asc(chores.createdAt));
  }

  /** With whether this is what finished it. When two people say so, that is the first one. */
  async updateChore(
    householdId: string,
    userId: string,
    id: string,
    { timeZone: typedIn, ...updates }: UpdateChore,
  ): Promise<{ chore: Chore; isFinished: boolean } | undefined> {
    return this.atHome(householdId, userId, async (tx, home) => {
      if (updates.dueDate) updates.dueDate = sameClock(updates.dueDate, typedIn ?? home.timeZone, home.timeZone);
      home.requireAll([updates.assignedTo]);
      const mine = and(eq(chores.id, id), eq(chores.householdId, householdId));
      const [before] = await tx.select().from(chores).where(mine).for("update");
      if (!before) return undefined;

      if (updates.repeats === null && !before.repeats) throw noLongerRepeats("chore");
      const next = { ...before, ...updates, updatedAt: new Date() };
      requireDueDate(next);
      if (updates.repeats !== undefined || updates.dueDate !== undefined) next.repeatsFrom = next.repeats ? next.dueDate : null;
      const [wasDone, isDone] = [before.status === "done", next.status === "done"];
      const isFinished = isDone && !wasDone;
      if (isFinished) Object.assign(next, { completedAt: new Date(), completedBy: userId });
      if (wasDone && !isDone) {
        Object.assign(next, { completedAt: null, completedBy: null });
        if (next.assignedTo && !home.members.includes(next.assignedTo)) next.assignedTo = null; // moved out since
        // The one that came after it goes again, unless someone has done something with it.
        const [undone] = await tx
          .delete(chores)
          .where(and(eq(chores.previousId, id), eq(chores.updatedAt, chores.createdAt)))
          .returning();
        if (undone && updates.repeats === undefined) Object.assign(next, { repeats: undone.repeats, repeatsFrom: undone.repeatsFrom });
      }

      const [updated] = await tx.update(chores).set(next).where(mine).returning();
      if (wasDone !== isDone || [updates.dueDate, updates.allDay, updates.reminder].some((change) => change !== undefined)) {
        await tx.delete(reminders).where(eq(reminders.choreId, id));
        await this.remindOfChore(tx, updated, home.timeZone);
      }
      return { chore: isFinished ? await this.handOnRepeat(tx, updated, home.timeZone) : updated, isFinished };
    });
  }

  /** Once a chore is done, the next one of its series appears. */
  private async handOnRepeat(tx: Transaction, done: Chore, timeZone: string): Promise<Chore> {
    if (!done.repeats || !done.repeatsFrom || !done.dueDate) return done;
    const { title, description, assignedTo, allDay, priority, category, estimatedDuration, notes, subtasks, reminder, repeats, repeatsFrom } = done;
    const [next] = await tx
      .insert(chores)
      .values({
        title, description, assignedTo, allDay, priority, category, estimatedDuration, notes, subtasks, reminder, repeats, repeatsFrom,
        householdId: done.householdId,
        previousId: done.id,
        dueDate: nextDueDate(repeatsFrom, repeats, done.dueDate, new Date(), timeZone),
      })
      .returning();
    await this.remindOfChore(tx, next, timeZone);
    const [ended] = await tx.update(chores).set({ repeats: null, repeatsFrom: null }).where(eq(chores.id, done.id)).returning();
    return ended;
  }

  /** With whether it was shown as repeating, because deleting one that does ends the series. */
  async deleteChore(householdId: string, userId: string, id: string, repeats: boolean): Promise<boolean> {
    return this.atHome(householdId, userId, async (tx) => {
      const mine = and(eq(chores.id, id), eq(chores.householdId, householdId));
      const [chore] = await tx.select({ repeats: chores.repeats }).from(chores).where(mine).for("update");
      if (!chore) return false;
      if (repeats !== !!chore.repeats) throw repeats ? noLongerRepeats("chore") : repeatsAgain("chore");
      await tx.delete(chores).where(mine);
      return true;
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
      const before = await this.useDraft(
        tx,
        { id: expense.id, householdId, userId, content: fingerprint({ expense, splits: splits.toSorted((a, b) => a.userId.localeCompare(b.userId)) }) },
        () => tx.select().from(expenses).where(and(eq(expenses.id, expense.id), eq(expenses.householdId, householdId))),
        ({ title, amount }) => `“${title}”, ${showMoney(toCents(amount))}`,
      );
      if (before) return { expense: before, isNew: false };

      const isEqual = expense.splitType === "equal";
      const allLiveHere = splits.every((split) => home.members.includes(split.userId));
      if (isEqual && !(allLiveHere && splits.length === home.members.length)) {
        throw new HttpError(409, "Someone joined or left. Check the shares and save again.");
      }
      home.requireAll([expense.paidBy, ...splits.map((split) => split.userId)]);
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
      if (!created) throw notSaved(); // the id of one that came by itself
      const shares = isEqual ? evenShares(expense.amount, home.members) : splits;
      await tx.insert(expenseSplits).values(shares.map((share) => ({ ...share, expenseId: created.id })));
      return { expense: created, isNew: true };
    });
  }

  /** Whether the next bill of a series should be there by now. It comes in the morning of its day. */
  private isBillDue = ({ nextOn, timeZone }: { nextOn: string | null; timeZone: string }, now: Date) =>
    nextOn !== null && momentAt({ date: nextOn, time: MORNING }, timeZone) <= now;

  /** At every home, or at one. */
  async dueBills(now: Date, householdId?: string, from: Transaction | typeof db = db): Promise<string[]> {
    // It can be a day later somewhere than it is here.
    const soon = await from
      .select({ id: expenses.id, nextOn: expenses.nextOn, timeZone: households.timeZone })
      .from(expenses)
      .innerJoin(households, eq(expenses.householdId, households.id))
      .where(and(lte(expenses.nextOn, addDays(dayOf(now, "UTC"), 1)), householdId ? eq(expenses.householdId, householdId) : undefined));
    return soon.filter((bill) => this.isBillDue(bill, now)).map(({ id }) => id);
  }

  /**
   * Adds the bill that follows this one, and hands the repeat on to it. Both happen or
   * neither does, so however many servers try, or stop halfway, it is there once.
   */
  async addNextBill(id: string, now: Date): Promise<Expense | null> {
    return db.transaction(async (tx) => {
      const [bill] = await tx.select({ householdId: expenses.householdId }).from(expenses).where(eq(expenses.id, id));
      return bill ? this.handOnBill(tx, await this.holdHome(tx, bill.householdId, null), id, now) : null;
    });
  }

  /**
   * Adds every bill that is due at a home by now, for the people who live there now. Call it
   * before that or the time zone changes, so a late bill never charges someone new or skips
   * someone who was there. If it fails, so does the change.
   */
  private async addDueBills(tx: Transaction, householdId: string): Promise<Expense[]> {
    const home = await this.holdHome(tx, householdId, null, "update");
    const [now, added]: [Date, Expense[]] = [new Date(), []];
    for (const id of await this.dueBills(now, householdId, tx)) {
      let bill = await this.handOnBill(tx, home, id, now);
      while (bill) {
        added.push(bill);
        bill = await this.handOnBill(tx, home, bill.id, now);
      }
    }
    return added;
  }

  private async handOnBill(tx: Transaction, { members, timeZone }: Home, id: string, now: Date): Promise<Expense | null> {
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
      })
      .returning();
    const shares =
      last.splitType === "equal"
        ? evenShares(last.amount, members)
        : await tx
            .select({ userId: expenseSplits.userId, amount: expenseSplits.amount })
            .from(expenseSplits)
            .where(and(eq(expenseSplits.expenseId, id), gt(expenseSplits.amount, "0")));
    await tx.insert(expenseSplits).values(shares.map((share) => ({ ...share, expenseId: next.id })));
    return next;
  }

  /** Undefined when there is no such bill. Says so when it was not repeating any more. */
  async stopRepeatingBill(householdId: string, userId: string, id: string): Promise<Expense | undefined> {
    return this.atHome(householdId, userId, async (tx) => {
      const mine = and(eq(expenses.id, id), eq(expenses.householdId, householdId));
      const [stopped] = await tx
        .update(expenses)
        .set({ repeats: null, repeatsFrom: null, nextOn: null })
        .where(and(mine, isNotNull(expenses.nextOn)))
        .returning();
      if (stopped) return stopped;
      const [bill] = await tx.select({ id: expenses.id }).from(expenses).where(mine);
      if (bill) throw noLongerRepeats("bill");
      return undefined;
    });
  }

  getExpenses(householdId: string): Promise<ExpenseDetails[]> {
    return this.expensesWhere(eq(expenses.householdId, householdId));
  }

  /** What is still open between someone and each other person, in every home they have lived in. */
  async getDebts(userId: string): Promise<Debt[]> {
    const debts = await this.debtsOf(userId);
    if (debts.length === 0) return [];
    const people = await db.select(publicUser(users)).from(users).where(inArray(users.id, debts.map((debt) => debt.userId)));
    return debts.map(({ userId: id, ...debt }) => ({ ...debt, user: people.find((person) => person.id === id)! }));
  }

  /** Inside a transaction, hand it over. Otherwise what was just added there does not count yet. */
  private async debtsOf(userId: string, from: Transaction | typeof db = db): Promise<OpenWith[]> {
    const share = from
      .select({ id: expenseSplits.id })
      .from(expenseSplits)
      .where(and(eq(expenseSplits.expenseId, expenses.id), eq(expenseSplits.userId, userId)));
    return debtsFor(await this.expensesWhere(or(eq(expenses.paidBy, userId), exists(share)), from), userId);
  }

  private async expensesWhere(condition: SQL | undefined, from: Transaction | typeof db = db): Promise<ExpenseDetails[]> {
    const rows = await from
      .select({ ...getTableColumns(expenses), paidByUser: sharedUser(users) })
      .from(expenses)
      .innerJoin(users, eq(expenses.paidBy, users.id))
      .where(condition)
      .orderBy(desc(expenses.createdAt));
    if (rows.length === 0) return [];

    const splits = await from
      .select({ ...getTableColumns(expenseSplits), user: sharedUser(users) })
      .from(expenseSplits)
      .innerJoin(users, eq(expenseSplits.userId, users.id))
      .where(inArray(expenseSplits.expenseId, rows.map((row) => row.id)));
    return withShares(rows, splits);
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

  /** With what they were told: whether it repeats, because deleting one that does ends the series, and what is still owed. */
  async deleteExpense(householdId: string, userId: string, id: string, { repeats, owed }: DeleteExpenseRequest): Promise<boolean> {
    return this.atHome(householdId, userId, async (tx) => {
      const [expense] = await tx
        .select({ nextOn: expenses.nextOn, paidBy: expenses.paidBy })
        .from(expenses)
        .where(and(eq(expenses.id, id), eq(expenses.householdId, householdId)))
        .for("update"); // Either the next bill is added first, or it never is.
      if (!expense) return false;
      if (repeats && !expense.nextOn) throw noLongerRepeats("bill");
      const splits = await tx.select().from(expenseSplits).where(eq(expenseSplits.expenseId, id)).for("update");
      if (owed !== owedOn({ ...expense, splits })) {
        throw new HttpError(409, "What is still owed on this bill has changed. Have a look before you delete it.");
      }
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
  ): Promise<{ event: CalendarEvent; isNew: boolean }> {
    return this.atHome(householdId, userId, async (tx, home) => {
      const zone = typedIn ?? home.timeZone;
      const event = eventOnClock(typed, zone, home.timeZone);
      const content = fingerprint({
        ...typed,
        startDate: wallTime(typed.startDate, zone),
        endDate: typed.endDate && wallTime(typed.endDate, zone),
        attendees: typed.attendees?.toSorted(),
      });
      const before = await this.useDraft(
        tx,
        { id: event.id, householdId, userId, content },
        () => tx.select().from(calendarEvents).where(and(eq(calendarEvents.id, event.id), eq(calendarEvents.householdId, householdId))),
        ({ title }) => `“${title}”`,
      );
      if (before) return { event: before, isNew: false };
      home.requireAll(event.attendees ?? []);
      if (outlastsRepeat(event, home.timeZone)) throw new HttpError(400, "It is still going on when it starts again");
      const [created] = await tx.insert(calendarEvents).values({ ...event, householdId, createdBy: userId }).returning();
      await this.remindOfEvent(tx, created, home.timeZone);
      return { event: created, isNew: true };
    });
  }

  async getCalendarEvents(householdId: string): Promise<CalendarEventDetails[]> {
    return db
      .select({ ...getTableColumns(calendarEvents), creator: sharedUser(users) })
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
    const due = chore.dueDate && momentOf(chore.dueDate, chore.allDay, timeZone);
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

  /** The ones that came due first go first. */
  async dueReminders(now: Date): Promise<{ id: string; householdId: string }[]> {
    return db
      .select({ id: reminders.id, householdId: households.id })
      .from(reminders)
      .leftJoin(chores, eq(reminders.choreId, chores.id))
      .leftJoin(calendarEvents, eq(reminders.eventId, calendarEvents.id))
      .innerJoin(households, or(eq(chores.householdId, households.id), eq(calendarEvents.householdId, households.id)))
      .where(lte(reminders.sendAt, now))
      .orderBy(asc(reminders.sendAt));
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
    if (!item?.reminder) return null; // deleted just now
    const { chore, event, timeZone } = found;
    return {
      id, takenUntil, timeZone, startsAt: taken.startsAt, sentTo: taken.sentTo,
      itemId: item.id, title: item.title, householdId: item.householdId, allDay: !!item.allDay,
      dueSince: reminderMoment(taken.startsAt, item.reminder, timeZone),
      kind: chore ? "chore" : "calendar",
      userIds: chore
        ? chore.assignedTo ? [chore.assignedTo] : null
        : event!.attendees?.length ? [event!.createdBy, ...event!.attendees] : null,
    };
  }

  /**
   * Plans another try while some devices did not get it and there is still time: until it starts, or until the
   * next reminder of a repeating event is due, which everyone else is waiting for. Otherwise it moves a
   * repeating event on to that next one, and forgets any other.
   */
  async finishReminder({ id, takenUntil, startsAt, itemId, kind, timeZone, dueSince, sentTo }: DueReminder, sent: Sent, now: Date): Promise<void> {
    const mine = and(eq(reminders.id, id), eq(reminders.sendAt, takenUntil));
    const [event] = kind === "calendar" ? await db.select().from(calendarEvents).where(eq(calendarEvents.id, itemId)) : [];
    const nextStart = event && nextEventMoment(event, startsAt > now ? startsAt : now, timeZone);
    const next = nextStart && { startsAt: nextStart, sendAt: reminderMoment(nextStart, event.reminder!, timeZone) };
    if (sent.tryAgain) {
      const until = next && next.sendAt < startsAt ? next.sendAt : startsAt;
      // Longer each time, so a push service that stays away is not asked every minute, but never too late.
      const [since, left] = [now.getTime() - dueSince.getTime(), until.getTime() - now.getTime()];
      const sendAt = new Date(now.getTime() + Math.max(30_000, Math.min(since, left / 2)));
      if (sendAt < until) {
        await db.update(reminders).set({ sendAt, sentTo: [...sentTo, ...sent.to] }).where(mine);
        return;
      }
    }
    if (next) await db.update(reminders).set({ ...next, sentTo: [] }).where(mine);
    else await db.delete(reminders).where(mine);
  }

  // Messages
  async createMessage(householdId: string, userId: string, content: string): Promise<MessageDetails> {
    return this.atHome(householdId, userId, async (tx) => {
      const [created] = await tx.insert(messages).values({ content, householdId, userId }).returning();
      const [user] = await tx.select(sharedUser(users)).from(users).where(eq(users.id, userId));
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
      .select({ ...getTableColumns(messages), user: sharedUser(users) })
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
      const [{ id }] = await tx.insert(roommateListings).values({ ...listing, createdBy: userId }).returning({ id: roommateListings.id });
      // One at a time, because the database driver copies all that goes in one go.
      for (const [position, data] of photos.entries()) await tx.insert(listingPhotos).values({ listingId: id, position, data });
      return id;
    });
  }

  /** Newest first. The newest of all is the featured one, worked out here, so there is always exactly one. */
  private listings(condition?: SQL): Promise<ListingDetails[]> {
    const images = sql<string[]>`array(
      select '/api/listing-photos/' || ${listingPhotos.id} from ${listingPhotos}
      where ${listingPhotos.listingId} = ${roommateListings.id} order by ${listingPhotos.position}
    )`;
    return db
      .select({ ...getTableColumns(roommateListings), creator: publicUser(users), images, featured: isNewest })
      .from(roommateListings)
      .leftJoin(users, eq(roommateListings.createdBy, users.id))
      .where(condition)
      .orderBy(desc(roommateListings.createdAt), desc(roommateListings.id));
  }

  getRoommateListings(featured?: boolean): Promise<ListingDetails[]> {
    return this.listings(featured === undefined ? undefined : sql`${isNewest} = ${featured}`);
  }

  async getRoommateListing(id: string): Promise<ListingDetails | undefined> {
    const [listing] = await this.listings(eq(roommateListings.id, id));
    return listing;
  }

  getUserRoommateListings(userId: string): Promise<ListingDetails[]> {
    return this.listings(eq(roommateListings.createdBy, userId));
  }

  async getListingPhoto(id: string): Promise<Buffer | undefined> {
    const [photo] = await db.select({ data: listingPhotos.data }).from(listingPhotos).where(eq(listingPhotos.id, id));
    return photo?.data;
  }

  async deleteRoommateListing(userId: string, id: string): Promise<boolean> {
    return db.transaction((tx) => this.removeListings(tx, and(eq(roommateListings.id, id), eq(roommateListings.createdBy, userId))));
  }

  /** The photos go with them. Says whether there were any. */
  private async removeListings(tx: Transaction, condition: SQL | undefined): Promise<boolean> {
    return (await tx.delete(roommateListings).where(condition).returning({ id: roommateListings.id })).length > 0;
  }

  // Push subscriptions
  /** Adds a device, or updates it each time the app starts there. One more than someone can have replaces the one not used for longest. */
  async savePushSubscription(userId: string, { endpoint, keys, kinds }: InsertPushSubscription): Promise<void> {
    const device = { userId, p256dhKey: keys.p256dh, authKey: keys.auth, kinds, lastUsedAt: new Date() };
    await db.transaction(async (tx) => {
      await this.holdAccount(tx, userId, "no key update"); // so two at once cannot both be the last one that fits
      await tx
        .insert(pushSubscriptions)
        .values({ endpoint, ...device })
        .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: device });
      const kept = tx
        .select({ id: pushSubscriptions.id })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, userId))
        .orderBy(desc(pushSubscriptions.lastUsedAt), desc(eq(pushSubscriptions.endpoint, endpoint)))
        .limit(MAX_DEVICES);
      await tx.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), notInArray(pushSubscriptions.id, kept)));
    });
  }

  async deletePushSubscription(userId: string, endpoint: string): Promise<void> {
    await db
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
  }

  /** For one that its push service does not know any more. */
  async forgetDevice(id: string): Promise<void> {
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, id));
  }

  async getUserPushSubscriptions(userId: string): Promise<PushSubscriptionRow[]> {
    return db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  }

  async getHouseholdPushSubscriptions(householdId: string): Promise<PushSubscriptionRow[]> {
    return db
      .select(getTableColumns(pushSubscriptions))
      .from(pushSubscriptions)
      .innerJoin(householdMembers, eq(pushSubscriptions.userId, householdMembers.userId))
      .where(eq(householdMembers.householdId, householdId));
  }
}

/** Bills with their shares. Looks at each share once, or a home with thousands of bills would hold up the whole server. */
export function withShares<B extends { id: string }, S extends { expenseId: string }>(bills: B[], shares: S[]): (B & { splits: S[] })[] {
  const byBill = Map.groupBy(shares, (share) => share.expenseId);
  return bills.map((bill) => ({ ...bill, splits: byBill.get(bill.id) ?? [] }));
}

/** Two moments for each of many rows, to save in one go and not hold the home for long. */
function movedRows(rows: [id: string, first: Date, second: Date | null][]) {
  const json = JSON.stringify(rows.map(([id, first, second]) => ({ id, first, second })));
  return sql`json_to_recordset(${json}::json) as moved(id uuid, first timestamptz, second timestamptz)`;
}

/** What a form sent, in short, with times as they were on the clock. */
const fingerprint = (sent: object) => createHash("sha256").update(JSON.stringify(sent)).digest("base64url");

/** Without a reason, because the draft or its id belongs to someone else. */
const notSaved = () => new HttpError(409, "This could not be saved. Please go back and add it again.");

const noLongerRepeats = (what: "bill" | "chore") =>
  new HttpError(409, `This ${what} does not repeat any more. If a newer one was just added, look there.`);
const repeatsAgain = (what: "chore") => new HttpError(409, `This ${what} repeats again. Have a look before you delete it.`);

const evenShares = (amount: string, members: string[]) =>
  splitEvenly(toCents(amount), members.length).map((cents, i) => ({ userId: members[i], amount: formatCents(cents) }));

function requireDueDate({ repeats, reminder, dueDate }: { repeats?: unknown; reminder?: unknown; dueDate?: Date | null }) {
  if ((repeats || reminder) && !dueDate) throw new HttpError(400, "Choose a due date first");
}

export const storage = new DatabaseStorage();
