import type { NextFunction, Request, RequestHandler, Response } from "express";
import { z, ZodError } from "zod";
import { HOME_HEADER, NO_HOME, type Household, type HouseholdMember } from "@shared/schema";
import { changedMeanwhile, HttpError } from "./errors";
import { storage } from "./storage";

/** Wraps an async route so every failure reaches the one error handler. */
export function route(handler: (req: Request, res: Response) => Promise<unknown>): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch((error) =>
      next(error instanceof ZodError ? new HttpError(400, error.issues[0].message) : error),
    );
  };
}

export const isAuthenticated: RequestHandler = (req, res, next) => {
  if (!req.isAuthenticated()) return res.status(401).json({ message: "Please sign in again" });
  next();
};

/** The home that was on the screen when someone changed something, or null when there was none. */
export function homeOnScreen(req: Request): string | null {
  const home = req.get(HOME_HEADER);
  if (home === NO_HOME) return null;
  if (!z.uuid().safeParse(home).success) throw new HttpError(400, "Refresh the app and try again");
  return home!;
}

/**
 * Where someone lives. The answer says which home it is about, whatever it is, so a page never shows one home's
 * things in another. A change only counts for the home that was on the screen, so nothing typed in one home ends
 * up in another. Reading is not held to that: the page finds out from the answer that they have moved.
 */
export async function requireHousehold(req: Request): Promise<HouseholdMember & { household: Household }> {
  const membership = await storage.getUserHousehold(req.user!.id);
  const home = membership?.householdId ?? null;
  req.res!.set(HOME_HEADER, home ?? NO_HOME);
  const isReading = req.method === "GET" || req.method === "HEAD";
  if (!isReading && homeOnScreen(req) !== home) throw changedMeanwhile();
  if (!membership) throw new HttpError(404, "No household found");
  return membership;
}

export function found<T>(value: T | undefined | false, what: string): T {
  if (!value) throw new HttpError(404, `${what} not found`);
  return value;
}
