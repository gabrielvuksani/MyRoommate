import type { NextFunction, Request, RequestHandler, Response } from "express";
import { ZodError } from "zod";
import type { Household, HouseholdMember } from "@shared/schema";
import { storage } from "./storage";

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** Wraps an async route so every failure reaches the one error handler. */
export function route(handler: (req: Request, res: Response) => Promise<unknown>): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch((error) =>
      next(error instanceof ZodError ? new HttpError(400, error.issues[0].message) : error),
    );
  };
}

export const isAuthenticated: RequestHandler = (req, res, next) => {
  if (!req.isAuthenticated()) return res.status(401).json({ message: "Unauthorized" });
  next();
};

export async function requireHousehold(req: Request): Promise<HouseholdMember & { household: Household }> {
  const membership = await storage.getUserHousehold(req.user!.id);
  if (!membership) throw new HttpError(404, "No household found");
  return membership;
}

export function found<T>(value: T | undefined | false, what: string): T {
  if (!value) throw new HttpError(404, `${what} not found`);
  return value;
}
