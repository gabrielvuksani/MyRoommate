import webpush from "web-push";
import type { PushKind, PushSubscriptionRow } from "@shared/schema";
import { config } from "./config";
import { deliver } from "./deliver";
import { HttpError } from "./errors";
import { storage } from "./storage";

export interface PushPayload {
  /** Which of a device's choices this falls under. */
  kind: PushKind;
  title: string;
  body: string;
  tag: string;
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

/** Its own for each thing, so two at the same moment both show. Push services take at most 32 characters. */
export const tagFor = (id: string) => id.replaceAll("-", "");

async function send(device: PushSubscriptionRow, { until, ...payload }: PushPayload): Promise<"sent" | "gone" | "failed"> {
  const secondsLeft = until ? Math.ceil((until.getTime() - Date.now()) / 1000) : DAY;
  if (secondsLeft <= 0) return "failed";
  try {
    const status = await deliver(
      { endpoint: device.endpoint, keys: { p256dh: device.p256dhKey, auth: device.authKey } },
      JSON.stringify(payload),
      { urgency: "high", TTL: Math.min(DAY, secondsLeft), topic: payload.tag },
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
async function sendAll(find: () => Promise<PushSubscriptionRow[]>, payload: PushPayload): Promise<Sent> {
  if (!config.vapid) return { to: [], tryAgain: false };
  try {
    const wanted = (await find()).filter((device) => device.kinds.includes(payload.kind));
    const results = await Promise.all(wanted.map((device) => send(device, payload)));
    return { to: wanted.filter((_, i) => results[i] === "sent").map(({ id }) => id), tryAgain: results.includes("failed") };
  } catch (error) {
    console.error("Could not send push:", error);
    return { to: [], tryAgain: true };
  }
}

export function pushToUser(userId: string, payload: PushPayload): Promise<Sent> {
  return sendAll(() => storage.getUserPushSubscriptions(userId), payload);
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
  const result = await send(device, {
    kind: "household",
    title: "Test notification",
    body: "This is what a notification looks like.",
    tag: "test-notification",
    url: "/profile",
  });
  if (result !== "sent") throw new HttpError(502, "Your browser's push service did not accept it. Turn notifications off and on again.");
}
