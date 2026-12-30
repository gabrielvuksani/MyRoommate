import { createHash, randomBytes, scrypt, timingSafeEqual } from "crypto";
import { promisify } from "util";
import type { Express, Request, RequestHandler } from "express";
import session from "express-session";
import { nanoid } from "nanoid";
import passport from "passport";
import { Strategy as LocalStrategy } from "passport-local";
import { z } from "zod";
import {
  deleteAccountSchema, deletePhotoSchema, forgotPasswordSchema, loginSchema, registerSchema, resetPasswordSchema, updateUserSchema,
  type Account, type SessionUser,
} from "@shared/schema";
import { config } from "./config";
import { sendEmail } from "./email";
import { HttpError } from "./errors";
import { found, homeOnScreen, isAuthenticated, route } from "./http";
import { aDay, limitTo } from "./limits";
import { billAdded, movedOut } from "./news";
import { announce, disconnectSession, disconnectUser } from "./realtime";
import { storage } from "./storage";
import { photoAddress, storesPhotos, uploadPhoto } from "./supabase";
import { photosIn, takePhotos } from "./uploads";

declare global {
  namespace Express {
    interface User extends SessionUser {}
  }
}

const scryptAsync = promisify(scrypt);
const HOUR = 60 * 60 * 1000;
const WEEK = 7 * 24 * HOUR;

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const buf = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${buf.toString("hex")}.${salt}`;
}

async function comparePasswords(supplied: string, stored: string) {
  const [hashed, salt] = stored.split(".");
  const suppliedBuf = (await scryptAsync(supplied, salt, 64)) as Buffer;
  return timingSafeEqual(Buffer.from(hashed, "hex"), suppliedBuf);
}

/** All that is kept of a reset link, so nobody can use one by reading the database. */
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

function toSessionUser(user: Account): SessionUser {
  const { password: _password, ...rest } = user;
  return rest;
}

function signIn(req: Request, user: Account): Promise<void> {
  return new Promise((resolve, reject) => req.login(toSessionUser(user), (err) => (err ? reject(err) : resolve())));
}

/** Ends this session and its live connections. The next person on this device must not get their notifications. */
async function signOut(req: Request, endpoint?: string): Promise<void> {
  if (!req.user) return; // Nothing to end, and what follows would write down a new session for anyone who asks.
  if (endpoint) await storage.deletePushSubscription(req.user.id, endpoint);
  const { sessionID } = req; // Signing out replaces it.
  await new Promise<void>((resolve, reject) => req.logout((err) => (err ? reject(err) : resolve())));
  disconnectSession(sessionID);
}

/** Emails a link for choosing a new password, if this address has an account. */
async function sendResetLink(email: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const user = await storage.createPasswordReset(email, hashToken(token), new Date(Date.now() + HOUR));
  if (!user) return;
  // Browsers keep what comes after a # to themselves, so the token never shows up in a request or a log.
  const link = new URL(`/reset-password#${token}`, config.email!.appUrl);
  await sendEmail(
    user.email,
    "Choose a new myRoommate password",
    `Someone asked for a new password for your myRoommate account. To choose one, open this link within an hour:\n\n${link}\n\nIf you did not ask for this, ignore this email. Your password stays the same.`,
  );
}

/** Tells someone that their password was changed, in case it was not them. Whoever did it can read their email. */
function sendPasswordChanged(email: string): Promise<void> {
  const link = new URL("/forgot-password", config.email!.appUrl);
  return sendEmail(
    email,
    "Your myRoommate password was changed",
    `The password of your myRoommate account was just changed. If that was you, there is nothing to do.\n\nIf it was not, someone else can read your email, so choose a new password there first and then ask for a new myRoommate link here:\n\n${link}`,
  );
}

/** Lets roommates see a new name, photo or colour. */
async function announceMe(userId: string) {
  const membership = await storage.getUserHousehold(userId);
  if (membership) announce(membership.householdId, "members");
}

// Against guessing a password, so only the wrong ones count.
const signInLimit = limitTo(20, { skipSuccessfulRequests: true });
// Each one that works takes time to check and stays for a week. Not for each account, or a stranger could lock someone out.
const allSignInsLimit = limitTo(60);
// Everyone gets a share of what the server does at once, so nobody may have any number of accounts.
const signUpLimit = limitTo(20);
const resetLimit = limitTo(20);
const mailLimit = limitTo(20, aDay); // a mail plan can have as few as 100 a day, for everyone
const photoLimit = limitTo(20); // each one is held in memory and keeps a line to the photo storage
// Counts the address asked for, whether or not it has an account, so nobody's inbox can be flooded.
const addressAsked = (req: Request) => forgotPasswordSchema.safeParse(req.body).data?.email;
const inboxLimit = limitTo(5, {
  windowMs: HOUR,
  skip: (req) => !addressAsked(req), // Not an address, which the route says itself.
  keyGenerator: (req) => addressAsked(req)!,
  message: { message: "Too many tries for this address. Please wait an hour." },
});

/** Sets up sign-in and returns the session handler, which live updates also use. */
export function setupAuth(app: Express, store: session.Store): RequestHandler {
  const sessionMiddleware = session({
    secret: config.sessionSecret,
    resave: false,
    rolling: true, // The week starts again each time they use the app.
    saveUninitialized: false,
    store,
    name: "sessionId",
    cookie: {
      httpOnly: true,
      secure: config.isProduction,
      sameSite: config.isProduction ? "strict" : "lax",
      maxAge: WEEK,
    },
  });
  app.use(sessionMiddleware);
  app.use(passport.initialize());
  app.use(passport.session());

  passport.use(
    new LocalStrategy({ usernameField: "email" }, async (email, password, done) => {
      try {
        const user = await storage.getUserByEmail(email);
        if (!user || !(await comparePasswords(password, user.password))) {
          return done(null, false, { message: "Invalid email or password" });
        }
        return done(null, user);
      } catch (error) {
        return done(error);
      }
    }),
  );
  passport.serializeUser((user, done) => done(null, user.id));
  passport.deserializeUser(async (id: string, done) => {
    try {
      const user = await storage.getUser(id);
      done(null, user ? toSessionUser(user) : false);
    } catch (error) {
      done(error);
    }
  });

  app.post("/api/register", signUpLimit, route(async (req, res) => {
    const data = registerSchema.parse(req.body);
    const user = await storage.createUser({
      id: nanoid(),
      email: data.email,
      password: await hashPassword(data.password),
      firstName: data.firstName,
      lastName: data.lastName,
      profileColor: data.profileColor,
    });
    if (!user) throw new HttpError(400, "Email already registered");
    await signIn(req, user);
    res.status(201).json(toSessionUser(user));
  }));

  app.post("/api/login", allSignInsLimit, signInLimit, (req, res, next) => {
    const input = loginSchema.safeParse(req.body);
    if (!input.success) return next(new HttpError(400, input.error.issues[0].message));
    req.body = input.data;
    passport.authenticate("local", (err: unknown, user: Account | false, info?: { message: string }) => {
      if (err) return next(err);
      if (!user) return next(new HttpError(401, info?.message || "Invalid email or password"));
      finishLogin(req, user).then(() => res.json(toSessionUser(user)), next);
    })(req, res, next);
  });

  const finishLogin = async (req: Request, user: Account) => {
    await signIn(req, user);
    // The password may have been changed while this one was being checked, and that signs everyone out.
    if ((await storage.getUser(user.id))?.password === user.password) return;
    await signOut(req);
    throw new HttpError(401, "Invalid email or password");
  };

  // Password reset. Both answers say nothing about who has an account.
  const requireEmail: RequestHandler = (_req, _res, next) =>
    next(config.email ? undefined : new HttpError(503, "This server cannot send emails, so passwords cannot be reset."));

  app.get("/api/forgot-password", (_req, res) => res.json({ available: !!config.email }));

  app.post("/api/forgot-password", requireEmail, mailLimit, inboxLimit, route(async (req, res) => {
    const { email } = forgotPasswordSchema.parse(req.body);
    res.json({ success: true });
    // Only looked up after the answer, so the time it takes gives nothing away either.
    sendResetLink(email).catch((error) => console.error("Could not make a reset link:", error));
  }));

  app.post("/api/reset-password", requireEmail, resetLimit, route(async (req, res) => {
    const { token, password, endpoint } = resetPasswordSchema.parse(req.body);
    const user = await storage.resetPassword(hashToken(token), await hashPassword(password));
    if (!user) throw new HttpError(400, "This link does not work any more. It lasts an hour and can be used once.");
    void sendPasswordChanged(user.email); // Saved by now, whatever happens next. Nobody waits for the email.
    disconnectUser(user.id);
    await signOut(req, endpoint); // Someone else may have been using this device.
    await signIn(req, user);
    res.json(toSessionUser(user));
  }));

  app.post("/api/logout", route(async (req, res) => {
    const { endpoint } = z.object({ endpoint: z.string().optional() }).parse(req.body ?? {});
    await signOut(req, endpoint);
    res.json({ success: true });
  }));

  app.delete("/api/user", signInLimit, isAuthenticated, route(async (req, res) => {
    const { password, isLastOne, debts } = deleteAccountSchema.parse(req.body);
    const home = homeOnScreen(req);
    const user = found(await storage.getUser(req.user!.id), "User");
    if (!(await comparePasswords(password, user.password))) throw new HttpError(403, "That is not your password");
    const { moved, addedBills } = await storage.deleteAccount(user.id, { home, isLastOne }, debts);
    if (!moved) {
      for (const bill of addedBills) billAdded(bill);
      throw new HttpError(409, "What is still owed has changed since you opened this. Have a look and try again.");
    }
    movedOut(user.id, moved);
    await signOut(req);
    res.json({ success: true });
  }));

  app.get("/api/user/debts", isAuthenticated, route(async (req, res) => {
    res.json(await storage.getDebts(req.user!.id));
  }));

  app.get("/api/user", isAuthenticated, (req, res) => res.json(req.user));

  app.patch("/api/user", isAuthenticated, route(async (req, res) => {
    const updates = updateUserSchema.parse(req.body);
    if (Object.keys(updates).length === 0) throw new HttpError(400, "No valid fields to update");
    const updated = found(await storage.updateUser(req.user!.id, updates), "User");
    await announceMe(updated.id);
    res.json(toSessionUser(updated));
  }));

  // Profile photos. The app only offers them when this server can keep them.
  app.get("/api/user/profile-image", (_req, res) => res.json({ available: storesPhotos }));

  app.post("/api/user/profile-image", photoLimit, isAuthenticated, takePhotos("profileImage", 1), route(async (req, res) => {
    const [photo] = photosIn(req);
    if (!photo) throw new HttpError(400, "No image file provided");
    if (!storesPhotos) throw new HttpError(503, "This server cannot keep profile photos.");
    const name = `profiles/${req.user!.id}-${nanoid()}.jpg`;
    const url = photoAddress(name);
    await storage.photoIsComing(url);
    try {
      await uploadPhoto(name, photo);
    } catch (error) {
      console.error("Could not upload a photo:", (error as Error).message);
      throw new HttpError(503, "The photo could not be saved. Please try again.");
    }
    const updated = await storage.setProfilePhoto(req.user!.id, url);
    if (!updated) throw new HttpError(401, "Please sign in again"); // The account was deleted while this was on its way.
    await announceMe(updated.id);
    res.json(toSessionUser(updated));
  }));

  app.delete("/api/user/profile-image", isAuthenticated, route(async (req, res) => {
    const { photo } = deletePhotoSchema.parse(req.body);
    const updated = found(await storage.setProfilePhoto(req.user!.id, null, photo), "User");
    await announceMe(updated.id);
    res.json(toSessionUser(updated));
  }));

  app.post("/api/user/clear-kicked-flag", isAuthenticated, route(async (req, res) => {
    await storage.clearKickedFlag(req.user!.id);
    res.json({ success: true });
  }));

  return sessionMiddleware;
}
