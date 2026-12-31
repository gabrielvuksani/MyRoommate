// The limits and checks that forms share with the server. The database tables stay
// out of this file, because everything in it is sent to the browser.
import { z } from "zod";

export const MAX_MESSAGE = 5000;
const MAX_DESCRIPTION = 5000;
export const MESSAGE_PAGE = 50;
export const MAX_LISTING_PHOTOS = 10;
export const MAX_PHOTO_BYTES = 1024 * 1024;

/** Every change says in this header which home was on the screen, or that there was none. Every answer about a home says which one. */
export const HOME_HEADER = "X-Home";
export const NO_HOME = "none";

export const pushKinds = ["message", "chore", "expense", "calendar", "household"] as const;
export type PushKind = (typeof pushKinds)[number];

export const title = z.string().trim().min(1, "Give it a title").max(255);
// A moment such as 2027-01-05T18:00:00Z, or a day on its own.
export const moment = z.union([z.iso.datetime({ offset: true }), z.iso.date()], "Choose a date").transform((value) => new Date(value));

const wholeDollars = z.number("Use whole dollars, such as 950").int("Use whole dollars, without cents").max(1_000_000, "That is too much");

/** A room cannot be free until a day before it is free from. For the end of a schema, as .refine(...freeInOrder). */
export const freeInOrder: [(room: { availableFrom: Date; availableTo?: Date | null }) => boolean, { path: string[]; message: string; when: () => boolean }] = [
  ({ availableFrom: from, availableTo: to }) => !(from instanceof Date && to instanceof Date) || to >= from,
  // Said along with whatever else is wrong, and not only once the rest is right.
  { path: ["availableTo"], message: "This is before the day it is free from", when: () => true },
];

/** The parts of a listing that people type in. The rest is chosen from a list. */
export const typedListingSchema = z.object({
  title,
  description: z.string().max(MAX_DESCRIPTION, `Descriptions can be up to ${MAX_DESCRIPTION} characters`).nullish(),
  rent: wholeDollars.min(1, "Rent must be more than zero"),
  utilities: wholeDollars.min(0, "Utilities cannot be negative").nullish(),
  location: z.string().trim().min(1, "Enter the street address").max(255),
  city: z.string().trim().min(1, "Enter the city").max(255),
  availableFrom: moment,
  availableTo: moment.nullish(),
  contactInfo: z.email("Please enter a valid email address for contact"),
}).refine(...freeInOrder);

export const updateUserSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required").max(100),
  lastName: z.string().trim().min(1, "Last name is required").max(100),
  profileColor: z.string().max(100),
}).partial();

// Phones like to add a capital or a space, and it is still the same address.
const email = z.string().trim().toLowerCase().pipe(z.email("Please enter a valid email address"));

export const loginSchema = z.object({
  email,
  password: z.string().min(1, "Password is required"),
});
export type LoginData = z.infer<typeof loginSchema>;

export const newPassword = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must be at most 128 characters");

export const forgotPasswordSchema = z.object({ email });
export const resetPasswordSchema = z.object({
  token: z.string().min(1).max(200),
  password: newPassword,
  /** This device's address at the push service, if someone was signed in on it. */
  endpoint: z.string().optional(),
});

export const registerSchema = z.object({
  email,
  password: newPassword,
  confirmPassword: z.string().optional(),
  firstName: updateUserSchema.shape.firstName.unwrap(),
  lastName: updateUserSchema.shape.lastName.unwrap(),
  profileColor: updateUserSchema.shape.profileColor,
}).refine((data) => !data.confirmPassword || data.password === data.confirmPassword, {
  message: "Passwords don't match",
  path: ["confirmPassword"],
});
export type RegisterData = z.infer<typeof registerSchema>;
