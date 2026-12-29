import { randomBytes, scrypt, timingSafeEqual } from "crypto";
import path from "path";
import { promisify } from "util";
import type { Express, RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import session from "express-session";
import { nanoid } from "nanoid";
import passport from "passport";
import { Strategy as LocalStrategy } from "passport-local";
import { z } from "zod";
import { loginSchema, registerSchema, updateUserSchema, type SessionUser, type User } from "@shared/schema";
import { config } from "./config";
import { HttpError } from "./errors";
import { found, isAuthenticated, route } from "./http";
import { announce, disconnectSession } from "./realtime";
import { storage } from "./storage";
import { deleteImageByUrl, uploadImage } from "./supabase";
import { imageUpload } from "./uploads";

declare global {
  namespace Express {
    interface User extends SessionUser {}
  }
}

const scryptAsync = promisify(scrypt);
const WEEK = 7 * 24 * 60 * 60 * 1000;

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

function toSessionUser(user: User): SessionUser {
  const { password: _password, verificationToken: _token, ...rest } = user;
  return rest;
}

/** Lets roommates see a new name, photo or colour. */
async function announceMe(userId: string) {
  const membership = await storage.getUserHousehold(userId);
  if (membership) announce(membership.householdId, "members");
}

const signInLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  message: { message: "Too many tries. Please wait a few minutes." },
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
        return done(null, toSessionUser(user));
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

  app.post("/api/register", signInLimit, route(async (req, res) => {
    const data = registerSchema.parse(req.body);
    const user = await storage.createUser({
      id: nanoid(),
      email: data.email,
      password: await hashPassword(data.password),
      firstName: data.firstName,
      lastName: data.lastName,
      phoneNumber: data.phoneNumber || null,
      dateOfBirth: data.dateOfBirth || null,
      profileColor: data.profileColor,
      verified: true, // There is no email check yet.
    });
    if (!user) throw new HttpError(400, "Email already registered");
    const sessionUser = toSessionUser(user);
    await new Promise<void>((resolve, reject) => req.login(sessionUser, (err) => (err ? reject(err) : resolve())));
    res.status(201).json(sessionUser);
  }));

  app.post("/api/login", signInLimit, (req, res, next) => {
    const input = loginSchema.safeParse(req.body);
    if (!input.success) return next(new HttpError(400, input.error.issues[0].message));
    req.body = input.data;
    passport.authenticate("local", (err: unknown, user: SessionUser | false, info?: { message: string }) => {
      if (err) return next(err);
      if (!user) return next(new HttpError(401, info?.message || "Invalid email or password"));
      req.login(user, (loginError) => (loginError ? next(loginError) : res.json(user)));
    })(req, res, next);
  });

  app.post("/api/logout", route(async (req, res) => {
    // The next person on this device must not get your notifications.
    const { endpoint } = z.object({ endpoint: z.string().optional() }).parse(req.body ?? {});
    if (req.user && endpoint) await storage.deletePushSubscription(req.user.id, endpoint);
    const { sessionID } = req; // Signing out replaces it.
    await new Promise<void>((resolve, reject) => req.logout((err) => (err ? reject(err) : resolve())));
    disconnectSession(sessionID);
    res.json({ success: true });
  }));

  app.get("/api/user", isAuthenticated, (req, res) => res.json(req.user));

  app.patch("/api/user", isAuthenticated, route(async (req, res) => {
    const updates = updateUserSchema.parse(req.body);
    if (Object.keys(updates).length === 0) throw new HttpError(400, "No valid fields to update");
    const updated = found(await storage.updateUser(req.user!.id, updates), "User");
    await announceMe(updated.id);
    res.json(toSessionUser(updated));
  }));

  app.post("/api/user/profile-image", isAuthenticated, imageUpload.single("profileImage"), route(async (req, res) => {
    if (!req.file) throw new HttpError(400, "No image file provided");
    const fileName = `profiles/${req.user!.id}-${nanoid()}${path.extname(req.file.originalname)}`;
    const url = await uploadImage(req.file.buffer, fileName, req.file.mimetype);
    if (!url) throw new HttpError(503, "The photo could not be saved. Please try again.");

    const updated = found(await storage.updateUserProfileImage(req.user!.id, url), "User");
    if (req.user!.profileImageUrl) await deleteImageByUrl(req.user!.profileImageUrl);
    await announceMe(updated.id);
    res.json(toSessionUser(updated));
  }));

  app.delete("/api/user/profile-image", isAuthenticated, route(async (req, res) => {
    const previous = req.user!.profileImageUrl;
    if (!previous) throw new HttpError(400, "No profile image to remove");
    const updated = found(await storage.updateUserProfileImage(req.user!.id, null), "User");
    await deleteImageByUrl(previous);
    await announceMe(updated.id);
    res.json(toSessionUser(updated));
  }));

  app.post("/api/user/clear-kicked-flag", isAuthenticated, route(async (req, res) => {
    await storage.clearKickedFlag(req.user!.id);
    res.json({ success: true });
  }));

  return sessionMiddleware;
}
