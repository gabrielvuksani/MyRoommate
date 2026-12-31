import { createHash } from "node:crypto";
import webpush from "web-push";
import type { PushKind, PushSubscriptionRow } from "@shared/schema";
import { config } from "./config";
import { deliver, LIMIT } from "./deliver";
import { HttpError } from "./errors";
import { storage } from "./storage";

export interface PushPayload {
  /** Which of a device's choices this falls under. */
  kind: PushKind;
  title: string;
  body: string;
  /** What it is about. A newer one about the same replaces it, and anything else shows beside it. */
  about: string[];
  url: string;
  /** No use to anyone after this. Without it, a push waits for a day. */
  until?: Date;
}

/** What came of a push to several devices. */
export interface Sent {
  /** The devices whose push service took it. */
  to: string[];
  /** Whether it is worth trying the others again. */
  tryAgain: boolean;
}

const DAY = 24 * 60 * 60;

if (config.vapid) {
  webpush.setVapidDetails(config.vapid.subject, config.vapid.publicKey, config.vapid.privateKey);
}

export const pushPublicKey = config.vapid?.publicKey ?? null;

/** Push services take at most 32 characters, and only letters, digits, - and _. */
const tagFor = (about: string[]) => createHash("sha256").update(JSON.stringify(about)).digest("base64url").slice(0, 32);

/**
 * How many can be on their way at once, for one home and for all of them together. Each holds a line open, and an
 * address that never answers holds it for long. A server can only have so many lines, and people need some too.
 */
const AT_ONCE = 20;
const TOGETHER = 200;
let onTheirWay = 0;
const homes = new Map<string, { onTheirWay: number; waiting: Set<() => void> }>();

let isGiving = false;

/**
 * Gives away the lines that are free, each to the home that has the fewest. So however much one home sends, it is
 * never in front of the others. One at a time, because starting a push keeps the whole server busy for a moment, and
 * two hundred of those in a row would hold up everyone's pages.
 */
function giveLines() {
  if (isGiving) return;
  isGiving = true;
  setImmediate(() => {
    isGiving = false;
    if (onTheirWay >= TOGETHER) return;
    const [next] = [...homes.values()]
      .filter((home) => home.waiting.size > 0 && home.onTheirWay < AT_ONCE)
      .sort((a, b) => a.onTheirWay - b.onTheirWay);
    if (!next) return;
    const [start] = next.waiting;
    next.waiting.delete(start);
    next.onTheirWay++;
    onTheirWay++;
    start();
    giveLines();
  });
}

/**
 * Sends once there is a line for it. The time limit includes waiting, so however many there are, each one is over by
 * then. One that would get its line too late to connect gives up.
 */
async function send(home: string, device: PushSubscriptionRow, payload: PushPayload): Promise<"sent" | "gone" | "failed"> {
  const askedAt = performance.now();
  const ours = homes.get(home) ?? { onTheirWay: 0, waiting: new Set() };
  homes.set(home, ours);
  const hasLine = await new Promise<boolean>((resolve) => {
    const start = () => {
      clearTimeout(givingUp);
      resolve(true);
    };
    const givingUp = setTimeout(() => {
      ours.waiting.delete(start);
      resolve(false);
    }, (LIMIT * 7) / 8);
    ours.waiting.add(start);
    giveLines();
  });
  try {
    return hasLine ? await sendNow(device, payload, Math.floor(LIMIT - (performance.now() - askedAt))) : "failed";
  } finally {
    if (hasLine) {
      ours.onTheirWay--;
      onTheirWay--;
    }
    if (ours.onTheirWay === 0 && ours.waiting.size === 0) homes.delete(home);
    giveLines();
  }
}

async function sendNow(device: PushSubscriptionRow, { until, about, ...payload }: PushPayload, timeLeft: number): Promise<"sent" | "gone" | "failed"> {
  const secondsLeft = until ? Math.ceil((until.getTime() - Date.now()) / 1000) : DAY;
  if (secondsLeft <= 0) return "failed";
  const tag = tagFor(about);
  try {
    const status = await deliver(
      { endpoint: device.endpoint, keys: { p256dh: device.p256dhKey, auth: device.authKey } },
      JSON.stringify({ ...payload, tag }),
      { urgency: "high", TTL: Math.min(DAY, secondsLeft), topic: tag },
      { limit: AbortSignal.timeout(timeLeft) },
    );
    if (status >= 200 && status < 300) return "sent";
    // The browser dropped this subscription, or it was made with an older key.
    if ([400, 401, 403, 404, 410].includes(status)) {
      await storage.forgetDevice(device.id);
      return "gone";
    }
    console.error("Push failed:", status);
  } catch (error) {
    console.error("Push failed:", (error as Error).message);
  }
  return "failed";
}

/** Sends to the devices that want this kind. Never throws: a push problem must not fail the request. */
async function sendAll(home: string, find: () => Promise<PushSubscriptionRow[]>, payload: PushPayload): Promise<Sent> {
  if (!config.vapid) return { to: [], tryAgain: false };
  try {
    const wanted = (await find()).filter((device) => device.kinds.includes(payload.kind));
    const results = await Promise.all(wanted.map((device) => send(home, device, payload)));
    return { to: wanted.filter((_, i) => results[i] === "sent").map(({ id }) => id), tryAgain: results.includes("failed") };
  } catch (error) {
    console.error("Could not send push:", error);
    return { to: [], tryAgain: true };
  }
}

/** For news about a home, for someone who does not live there any more. */
export function pushToUser(householdId: string, userId: string, payload: PushPayload): Promise<Sent> {
  return sendAll(householdId, () => storage.getUserPushSubscriptions(userId), payload);
}

interface Audience {
  /** The one person who knows already. */
  except?: string;
  /** Only these people, or null for everyone. */
  only?: string[] | null;
  /** Devices that have it already. */
  notAgain?: string[];
}

/** Reaches people who live there now. */
export function pushToHousehold(householdId: string, payload: PushPayload, { except, only, notAgain }: Audience = {}): Promise<Sent> {
  return sendAll(
    householdId,
    async () =>
      (await storage.getHouseholdPushSubscriptions(householdId)).filter(
        ({ id, userId }) => userId !== except && (!only || only.includes(userId)) && !notAgain?.includes(id),
      ),
    payload,
  );
}

/** Tries one device, whatever kinds it wants, and says which part did not work. */
export async function testDevice(userId: string, endpoint: string): Promise<void> {
  if (!config.vapid) throw new HttpError(503, "This server does not send notifications.");
  const device = (await storage.getUserPushSubscriptions(userId)).find((s) => s.endpoint === endpoint);
  if (!device) throw new HttpError(404, "This device is not signed up. Turn notifications off and on again.");
  // In a line of their own, because they may have no home.
  const result = await send(userId, device, {
    kind: "household",
    title: "Test notification",
    body: "This is what a notification looks like.",
    about: ["test"],
    url: "/profile",
  });
  if (result !== "sent") throw new HttpError(502, "Your browser's push service did not accept it. Turn notifications off and on again.");
}
