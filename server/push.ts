import webpush from "web-push";
import type { PushKind, PushSubscriptionRow } from "@shared/schema";
import { config } from "./config";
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

const DAY = 24 * 60 * 60;

if (config.vapid) {
  webpush.setVapidDetails(config.vapid.subject, config.vapid.publicKey, config.vapid.privateKey);
}

export const pushPublicKey = config.vapid?.publicKey ?? null;

async function send(subscription: PushSubscriptionRow, { until, ...payload }: PushPayload): Promise<boolean> {
  const secondsLeft = until ? Math.ceil((until.getTime() - Date.now()) / 1000) : DAY;
  try {
    await webpush.sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dhKey, auth: subscription.authKey },
      },
      JSON.stringify(payload),
      { urgency: "high", TTL: Math.max(0, Math.min(DAY, secondsLeft)), topic: payload.tag, timeout: 10_000 },
    );
    return true;
  } catch (error: any) {
    // The browser dropped this subscription, or it was made with an older key.
    if ([400, 401, 403, 404, 410].includes(error?.statusCode)) {
      await storage.deactivatePushSubscription(subscription.endpoint);
    } else {
      console.error("Push failed:", error?.statusCode ?? error?.message);
    }
    return false;
  }
}

/** Sends to the devices that want this kind. Never throws: a push problem must not fail the request. */
async function sendAll(find: () => Promise<PushSubscriptionRow[]>, payload: PushPayload): Promise<void> {
  if (!config.vapid) return;
  try {
    const wanted = (await find()).filter((subscription) => subscription.kinds.includes(payload.kind));
    await Promise.all(wanted.map((subscription) => send(subscription, payload)));
  } catch (error) {
    console.error("Could not send push:", error);
  }
}

export function pushToUser(userId: string, payload: PushPayload): Promise<void> {
  return sendAll(() => storage.getUserPushSubscriptions(userId), payload);
}

/** Reaches people who live there now: all of them, or only the ones named, and never the one left out. */
export function pushToHousehold(
  householdId: string,
  payload: PushPayload,
  exceptUserId?: string,
  onlyUserIds: string[] | null = null,
): Promise<void> {
  return sendAll(
    async () =>
      (await storage.getHouseholdPushSubscriptions(householdId)).filter(
        ({ userId }) => userId !== exceptUserId && (!onlyUserIds || onlyUserIds.includes(userId)),
      ),
    payload,
  );
}

/** Tries one device, whatever kinds it wants, and says which part did not work. */
export async function testDevice(userId: string, endpoint: string): Promise<void> {
  if (!config.vapid) throw new HttpError(503, "This server does not send notifications.");
  const device = (await storage.getUserPushSubscriptions(userId)).find((s) => s.endpoint === endpoint);
  if (!device) throw new HttpError(404, "This device is not signed up. Turn notifications off and on again.");
  const accepted = await send(device, {
    kind: "household",
    title: "Test notification",
    body: "This is what a notification looks like.",
    tag: "test-notification",
    url: "/profile",
  });
  if (!accepted) throw new HttpError(502, "Your browser's push service did not accept it. Turn notifications off and on again.");
}
