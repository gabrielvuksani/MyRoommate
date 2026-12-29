import {
  pgTable,
  text,
  varchar,
  timestamp,
  date,
  jsonb,
  index,
  integer,
  boolean,
  customType,
  decimal,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { nanoid } from "nanoid";
import { billRepeats, choreRepeats, eventRepeats, isCityZone, isTimeZone, reminders as reminderChoices } from "./dates";
import { formatCents, parseHundredths, splitTypes, toCents } from "./money";
import { MAX_MESSAGE, moment, pushKinds, title, typedListingSchema, updateUserSchema } from "./rules";

// In the browser, import these from ./rules, so the tables are not downloaded too.
export * from "./rules";

// Sign-in sessions, written by connect-pg-simple
export const sessions = pgTable(
  "sessions",
  {
    sid: varchar("sid").primaryKey(),
    sess: jsonb("sess").notNull(),
    expire: timestamp("expire", { withTimezone: true }).notNull(),
  },
  (table) => [index("IDX_session_expire").on(table.expire)],
);

// Someone who deletes their account keeps a row without an email or a password, so
// the bills and messages they shared still have a name on them.
export const users = pgTable("users", {
  id: varchar("id").primaryKey().notNull(),
  email: varchar("email").unique(),
  password: varchar("password"),
  firstName: varchar("first_name"),
  lastName: varchar("last_name"),
  profileImageUrl: varchar("profile_image_url"),
  profileColor: varchar("profile_color").default('blue'),
  verified: boolean("verified").default(false),
  verificationToken: varchar("verification_token"),
  phoneNumber: varchar("phone_number"),
  dateOfBirth: date("date_of_birth"),
  idVerified: boolean("id_verified").default(false),
  wasKickedFromHousehold: boolean("was_kicked_from_household").default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

// The one link someone can use to choose a new password. Asking again replaces it.
export const passwordResets = pgTable("password_resets", {
  userId: varchar("user_id").primaryKey().references(() => users.id),
  tokenHash: varchar("token_hash").unique().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

// Households table
export const households = pgTable("households", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 255 }).notNull(),
  inviteCode: varchar("invite_code", { length: 8 }).unique().notNull(),
  createdBy: varchar("created_by").references(() => users.id).notNull(),
  timeZone: varchar("time_zone").notNull(), // decides what day and what time it is at home
  rentAmount: decimal("rent_amount", { precision: 10, scale: 2 }),
  rentDueDay: integer("rent_due_day"),
  currency: varchar("currency", { length: 3 }).default("USD"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

// Household members
export const householdMembers = pgTable("household_members", {
  id: uuid("id").primaryKey().defaultRandom(),
  householdId: uuid("household_id").references(() => households.id).notNull(),
  userId: varchar("user_id").references(() => users.id).notNull().unique(), // one household per person
  role: varchar("role", { enum: ["admin", "member"] }).default("member").notNull(),
  joinedAt: timestamp("joined_at", { withTimezone: true }).defaultNow().notNull(),
});

// Chores table
export const chores = pgTable("chores", {
  id: uuid("id").primaryKey().defaultRandom(),
  householdId: uuid("household_id").references(() => households.id).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description"),
  status: varchar("status", { enum: ["todo", "doing", "done"] }).default("todo").notNull(),
  assignedTo: varchar("assigned_to").references(() => users.id),
  dueDate: timestamp("due_date", { withTimezone: true }),
  // Only the newest chore of a series repeats. Finishing it hands this on to the next one.
  repeats: varchar("repeats", { enum: choreRepeats }),
  repeatsFrom: timestamp("repeats_from", { withTimezone: true }), // the first due date, which every later one is counted from
  previousId: uuid("previous_id").unique().references((): AnyPgColumn => chores.id, { onDelete: "set null" }),
  streak: integer("streak").default(0),
  completedAt: timestamp("completed_at", { withTimezone: true }), // set by the server when it becomes done
  priority: varchar("priority", { enum: ["low", "medium", "high", "urgent"] }).default("medium").notNull(),
  category: varchar("category").default("general"), // general, cleaning, cooking, maintenance, shopping, finance
  estimatedDuration: integer("estimated_duration"), // in minutes
  notes: text("notes"),
  subtasks: text("subtasks").array(), // array of subtask strings
  reminder: varchar("reminder", { enum: reminderChoices }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

// Expenses table
export const expenses = pgTable("expenses", {
  id: uuid("id").primaryKey(), // made by the form, so saving twice makes one bill
  householdId: uuid("household_id").references(() => households.id).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  paidBy: varchar("paid_by").references(() => users.id).notNull(),
  createdBy: varchar("created_by").references(() => users.id).notNull(),
  date: date("date").notNull(), // the day it was spent
  category: varchar("category"),
  splitType: varchar("split_type", { enum: splitTypes }).default("equal").notNull(),
  notes: text("notes"),
  // Only the newest bill of a series repeats. With no next date, it stopped because someone on it moved out.
  repeats: varchar("repeats", { enum: billRepeats }),
  repeatsFrom: date("repeats_from"), // the first date, which every later one is counted from
  nextOn: date("next_on"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [index("idx_expenses_next_on").on(table.nextOn)]);

// Expense splits
export const expenseSplits = pgTable("expense_splits", {
  id: uuid("id").primaryKey().defaultRandom(),
  expenseId: uuid("expense_id").references(() => expenses.id).notNull(),
  userId: varchar("user_id").references(() => users.id).notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  settled: boolean("settled").default(false).notNull(),
  settledAt: timestamp("settled_at", { withTimezone: true }),
});

// Calendar events
export const calendarEvents = pgTable("calendar_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  householdId: uuid("household_id").references(() => households.id).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description"),
  startDate: timestamp("start_date", { withTimezone: true }).notNull(),
  endDate: timestamp("end_date", { withTimezone: true }),
  color: varchar("color").default("#007AFF"),
  type: varchar("type"), // rent, utility, social, chore, bill, meeting, personal, other
  location: text("location"),
  attendees: text("attendees").array(), // array of user IDs
  reminder: varchar("reminder", { enum: reminderChoices }),
  repeats: varchar("repeats", { enum: eventRepeats }), // only the first time is stored
  allDay: boolean("all_day").default(false),
  notes: text("notes"),
  createdBy: varchar("created_by").references(() => users.id).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// The next reminder to send for a chore or an event. Sending it moves it on or removes it.
export const reminders = pgTable("reminders", {
  id: uuid("id").primaryKey().defaultRandom(),
  choreId: uuid("chore_id").unique().references(() => chores.id, { onDelete: "cascade" }),
  eventId: uuid("event_id").unique().references(() => calendarEvents.id, { onDelete: "cascade" }),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(), // too late to remind anyone after this
  sendAt: timestamp("send_at", { withTimezone: true }).notNull(),
}, (table) => [index("idx_reminders_send_at").on(table.sendAt)]);

// Messages table
export const messages = pgTable("messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  householdId: uuid("household_id").references(() => households.id).notNull(),
  userId: varchar("user_id").references(() => users.id).notNull(),
  content: text("content").notNull(),
  type: varchar("type").default("text"), // text, system, attachment
  linkedTo: varchar("linked_to"), // bill_id, chore_id, event_id, grocery_id
  linkedType: varchar("linked_type"), // bill, chore, event, grocery
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// Shopping list items
export const shoppingItems = pgTable("shopping_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  householdId: uuid("household_id").references(() => households.id).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  quantity: integer("quantity").default(1),
  completed: boolean("completed").default(false),
  completedBy: varchar("completed_by").references(() => users.id),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdBy: varchar("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// Push notification subscriptions
// One row per device. The endpoint belongs to whoever signed in on it last, so a
// shared phone never keeps receiving the previous person's notifications.
export const pushSubscriptions = pgTable("push_subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: varchar("user_id").references(() => users.id).notNull(),
  endpoint: text("endpoint").notNull().unique(),
  p256dhKey: text("p256dh_key").notNull(),
  authKey: text("auth_key").notNull(),
  kinds: text("kinds", { enum: pushKinds }).array().notNull(), // what this device wants to hear about
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("idx_push_subscriptions_user_id").on(table.userId),
]);

export const roommateListings = pgTable("roommate_listings", {
  id: text("id").primaryKey().$defaultFn(() => nanoid()),
  title: text("title").notNull(),
  description: text("description"),
  rent: integer("rent").notNull(),
  utilities: integer("utilities"), // Separate utilities cost
  location: text("location").notNull(), // Street address
  city: text("city").notNull(),
  state: text("state"),
  zipCode: text("zip_code"),
  university: text("university"), // University name
  distanceToCampus: text("distance_to_campus"),
  availableFrom: timestamp("available_from", { withTimezone: true }).notNull(),
  availableTo: timestamp("available_to", { withTimezone: true }), // Lease end date
  roomType: text("room_type", { enum: ["private", "shared", "studio"] }).notNull(),
  housingType: text("housing_type", { enum: ["apartment", "house", "condo", "townhouse", "dorm", "shared_house"] }).notNull(),
  genderPreference: text("gender_preference", { enum: ["male", "female", "any", "non_binary"] }),
  studentYear: text("student_year", { enum: ["freshman", "sophomore", "junior", "senior", "graduate", "any"] }),
  studyHabits: text("study_habits", { enum: ["quiet", "moderate", "social", "flexible"] }),
  socialPreferences: text("social_preferences", { enum: ["introverted", "extroverted", "balanced", "flexible"] }),
  lifestylePreferences: text("lifestyle_preferences").array(), // ["non_smoking", "pet_friendly", "vegetarian", etc.]
  amenities: text("amenities").array(),
  contactInfo: text("contact_info"),
  verified: boolean("verified").default(false).notNull(), // Student verification status
  isActive: boolean("is_active").default(true).notNull(),
  featured: boolean("featured").default(false).notNull(),
  createdBy: text("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

const bytea = customType<{ data: Buffer; driverData: Uint8Array }>({
  dataType: () => "bytea",
  fromDriver: (bytes) => Buffer.from(bytes),
});

// Each photo is a JPEG of its own, so lists can point to photos without carrying them.
export const listingPhotos = pgTable("listing_photos", {
  id: text("id").primaryKey().$defaultFn(() => nanoid()),
  listingId: text("listing_id").references(() => roommateListings.id, { onDelete: "cascade" }).notNull(),
  position: integer("position").notNull(),
  data: bytea("data").notNull(),
}, (table) => [index("idx_listing_photos_listing_id").on(table.listingId)]);

// Insert schemas
export const insertHouseholdSchema = createInsertSchema(households, {
  name: z.string().trim().min(1, "Household name is required").max(255),
  // Some browsers do not know where they are, and that should not keep anyone from moving in.
  timeZone: z.string().transform((zone) => (isTimeZone(zone) ? zone : "UTC")),
}).omit({
  id: true,
  inviteCode: true,
  createdBy: true,
  createdAt: true,
  updatedAt: true,
});

export const changeTimeZoneSchema = z.object({ timeZone: z.string().refine(isCityZone, "Choose a time zone from the list") });

// Request bodies name every field they take and refuse the rest, so a form that
// sends the wrong name finds out. The server fills in ids, the household and the author.
const money = z.union([z.string(), z.number()]).transform((value, ctx) => {
  const cents = parseHundredths(String(value));
  if (cents !== null) return formatCents(cents);
  ctx.addIssue({ code: "custom", message: "Amounts cannot be negative or have more than two decimals" });
  return z.NEVER;
});

// The zone the times in a request were typed in, because the home's may change before it arrives.
const typedIn = { timeZone: z.string().refine(isTimeZone, "There is no such time zone").optional() };

export const insertChoreSchema = createInsertSchema(chores, {
  title,
  dueDate: moment.nullish(),
  assignedTo: z.string().nullish().transform((id) => (id === "" ? null : id)),
}).pick({
  title: true,
  description: true,
  status: true,
  assignedTo: true,
  dueDate: true,
  repeats: true,
  priority: true,
  category: true,
  estimatedDuration: true,
  notes: true,
  subtasks: true,
  reminder: true,
}).extend(typedIn).strict();
export const updateChoreSchema = insertChoreSchema.partial();

export const insertExpenseSchema = createInsertSchema(expenses, {
  id: z.uuid(),
  title,
  amount: money.refine((amount) => Number(amount) > 0, "Amount must be more than zero"),
  paidBy: z.string().min(1, "Choose who paid"),
  date: z.iso.date("Choose a date"),
  splitType: z.enum(splitTypes).default("equal"),
}).pick({
  id: true,
  title: true,
  amount: true,
  paidBy: true,
  date: true,
  category: true,
  splitType: true,
  notes: true,
  repeats: true,
}).strict();
// A saved bill stays as it is. The one thing that can change is that it stops repeating.
export const stopRepeatingSchema = z.strictObject({ repeats: z.null() });

export const insertExpenseSplitSchema = z.strictObject({ userId: z.string().min(1), amount: money });

export const createExpenseRequestSchema = z.strictObject({
  expense: insertExpenseSchema,
  splits: z.array(insertExpenseSplitSchema).min(1).max(100),
}).superRefine(({ expense, splits }, ctx) => {
  const total = splits.reduce((sum, split) => sum + toCents(split.amount), 0);
  if (total !== toCents(expense.amount)) {
    ctx.addIssue({ code: "custom", path: ["splits"], message: "The shares must add up to the total" });
  }
  if (new Set(splits.map((split) => split.userId)).size !== splits.length) {
    ctx.addIssue({ code: "custom", path: ["splits"], message: "Each person can only have one share" });
  }
});

export const insertCalendarEventSchema = createInsertSchema(calendarEvents, {
  title,
  startDate: moment,
  endDate: moment.nullish(),
  attendees: z.array(z.string()).max(100).nullish(),
}).pick({
  title: true,
  description: true,
  startDate: true,
  endDate: true,
  color: true,
  type: true,
  location: true,
  attendees: true,
  reminder: true,
  repeats: true,
  allDay: true,
  notes: true,
}).extend(typedIn).strict().refine(({ startDate, endDate }) => !endDate || endDate >= startDate, "The end is before the start");

export const insertMessageSchema = z.object({
  content: z.string().trim().min(1, "Write something first").max(MAX_MESSAGE, `Messages can be up to ${MAX_MESSAGE} characters`),
});

export const insertRoommateListingSchema = createInsertSchema(roommateListings, typedListingSchema.shape).pick({
  title: true,
  description: true,
  rent: true,
  utilities: true,
  location: true,
  city: true,
  state: true,
  zipCode: true,
  university: true,
  distanceToCampus: true,
  availableFrom: true,
  availableTo: true,
  roomType: true,
  housingType: true,
  genderPreference: true,
  studentYear: true,
  studyHabits: true,
  socialPreferences: true,
  lifestylePreferences: true,
  amenities: true,
  contactInfo: true,
}).strict();
export const updateRoommateListingSchema = insertRoommateListingSchema.partial();

export const insertPushSubscriptionSchema = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  kinds: z.array(z.enum(pushKinds)).default([...pushKinds]),
});

// Types
export type User = typeof users.$inferSelect;
/** Someone who can sign in, as opposed to a former member. */
export type Account = User & { email: string; password: string };
export type NewAccount = typeof users.$inferInsert & { email: string; password: string };
export type UpdateUser = z.infer<typeof updateUserSchema>;

// What other people may see. Anything not listed here stays on the server.
export type PublicUser = Pick<User, "id" | "firstName" | "lastName" | "profileImageUrl" | "profileColor">;
export type HouseholdUser = PublicUser & Pick<User, "email">;
// What someone may see about themselves.
export type SessionUser = Omit<Account, "password" | "verificationToken">;
export type Debt = { user: PublicUser; owesYou: number; youOwe: number };

export type Household = typeof households.$inferSelect;
export type InsertHousehold = z.infer<typeof insertHouseholdSchema>;
export type HouseholdMember = typeof householdMembers.$inferSelect;
export type Chore = typeof chores.$inferSelect;
export type InsertChore = z.infer<typeof insertChoreSchema>;
export type UpdateChore = z.infer<typeof updateChoreSchema>;
export type Expense = typeof expenses.$inferSelect;
export type InsertExpense = z.infer<typeof insertExpenseSchema>;
export type ExpenseSplit = typeof expenseSplits.$inferSelect;
export type InsertExpenseSplit = z.infer<typeof insertExpenseSplitSchema>;
export type CalendarEvent = typeof calendarEvents.$inferSelect;
export type InsertCalendarEvent = z.infer<typeof insertCalendarEventSchema>;
export type Message = typeof messages.$inferSelect;
export type RoommateListing = typeof roommateListings.$inferSelect;

// What the API answers with, once other people's details are cut down to the lists above.
export type HouseholdDetails = Household & { members: (HouseholdMember & { user: HouseholdUser })[] };
export type ChoreDetails = Chore & { assignedUser: HouseholdUser | null };
export type ExpenseDetails = Expense & {
  paidByUser: HouseholdUser;
  splits: (ExpenseSplit & { user: HouseholdUser })[];
};
export type CalendarEventDetails = CalendarEvent & { creator: HouseholdUser };
export type MessageDetails = Message & { user: HouseholdUser };
export type ListingDetails = RoommateListing & {
  creator: PublicUser | null;
  /** The address of each photo. */
  images: string[];
};
/** The same thing after a trip through JSON, where dates become text. */
export type Sent<T> = T extends Date ? string : T extends object ? { [K in keyof T]: Sent<T[K]> } : T;

export type InsertRoommateListing = z.infer<typeof insertRoommateListingSchema>;
export type UpdateRoommateListing = z.infer<typeof updateRoommateListingSchema>;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type InsertPushSubscription = z.infer<typeof insertPushSubscriptionSchema>;
