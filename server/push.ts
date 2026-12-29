import webpush from "web-push";
import type { PushSubscriptionRow } from "@shared/schema";
import { config } from "./config";
import { storage } from "./storage";

export interface PushPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
}

if (config.vapid) {
  webpush.setVapidDetails(config.vapid.subject, config.vapid.publicKey, config.vapid.privateKey);
}

export const pushPublicKey = config.vapid?.publicKey ?? null;

async function send(subscription: PushSubscriptionRow, payload: PushPayload): Promise<boolean> {
  try {
    await webpush.sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dhKey, auth: subscription.authKey },
      },
      JSON.stringify(payload),
      { urgency: "high", TTL: 300, topic: payload.tag },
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

async function sendAll(subscriptions: PushSubscriptionRow[], payload: PushPayload): Promise<number> {
  const results = await Promise.all(subscriptions.map((subscription) => send(subscription, payload)));
  return results.filter(Boolean).length;
}

/** Returns how many devices were reached. Never throws: a push problem must not fail the request. */
export async function pushToUser(userId: string, payload: PushPayload): Promise<number> {
  if (!config.vapid) return 0;
  try {
    return await sendAll(await storage.getUserPushSubscriptions(userId), payload);
  } catch (error) {
    console.error("Could not send push:", error);
    return 0;
  }
}

export async function pushToHousehold(householdId: string, exceptUserId: string, payload: PushPayload): Promise<number> {
  if (!config.vapid) return 0;
  try {
    const subscriptions = await storage.getHouseholdPushSubscriptions(householdId);
    return await sendAll(subscriptions.filter((s) => s.userId !== exceptUserId), payload);
  } catch (error) {
    console.error("Could not send push:", error);
    return 0;
  }
}
