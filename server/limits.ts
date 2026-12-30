import type { Request } from "express";
import { rateLimit, type Options } from "express-rate-limit";

const QUARTER_HOUR = 15 * 60_000;

/** At most this many tries in a quarter of an hour, for each address unless told otherwise. The ones that work count too. */
export const limitTo = (limit: number, more: Partial<Options> = {}) =>
  rateLimit({ windowMs: QUARTER_HOUR, limit, message: { message: "Too many tries. Please wait a few minutes." }, ...more });

/** For each person, because people who live together often share an address. */
export const byPerson = { keyGenerator: (req: Request) => req.user!.id };
