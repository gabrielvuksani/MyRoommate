import { pushKinds, type PushKind } from "@shared/rules";
import { apiRequest } from "./queryClient";

/** What someone chose on this device. Kept here so it is still there after a restart. */
export interface NotificationChoice {
  on: boolean;
  kinds: PushKind[];
}

// By person, so signing in on someone else's phone does not turn anything on for you.
const storageKey = (userId: string) => `notifications-${userId}`;

export function savedChoice(userId: string): NotificationChoice {
  const saved = localStorage.getItem(storageKey(userId));
  return saved ? JSON.parse(saved) : { on: false, kinds: [...pushKinds] };
}

function save(userId: string, choice: NotificationChoice): NotificationChoice {
  localStorage.setItem(storageKey(userId), JSON.stringify(choice));
  return choice;
}

export function canNotify(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

async function pushManager(): Promise<PushManager> {
  await navigator.serviceWorker.register("/sw.js");
  return (await navigator.serviceWorker.ready).pushManager;
}

function decodeKey(base64Url: string): Uint8Array<ArrayBuffer> {
  const raw = atob(base64Url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

function sameKey(current: ArrayBuffer | null, wanted: Uint8Array): boolean {
  const bytes = new Uint8Array(current ?? new ArrayBuffer(0));
  return bytes.length === wanted.length && bytes.every((byte, i) => byte === wanted[i]);
}

/** Signs this device up, or updates what it wants. Replaces a sign-up made with an older server key. */
async function subscribe(kinds: PushKind[]): Promise<void> {
  const { publicKey } = await (await apiRequest("GET", "/api/push/public-key")).json();
  if (!publicKey) throw new Error("This server does not send notifications.");
  const key = decodeKey(publicKey);
  const manager = await pushManager();

  let subscription = await manager.getSubscription();
  if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await manager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).catch(() => {
    throw new Error("Your browser could not reach its push service. Check your connection and try again.");
  });
  await apiRequest("POST", "/api/push/subscribe", { ...subscription.toJSON(), kinds });
}

export async function turnOn(userId: string): Promise<NotificationChoice> {
  if ((await Notification.requestPermission()) !== "granted") {
    throw new Error("Notifications are blocked for this site. Allow them in your browser's settings, then try again.");
  }
  const { kinds } = savedChoice(userId);
  await subscribe(kinds);
  return save(userId, { on: true, kinds });
}

/** Removes this device's sign-up on the server and in the browser. Other devices keep theirs. */
export async function turnOff(userId: string): Promise<NotificationChoice> {
  const subscription = await (await pushManager()).getSubscription();
  if (subscription) {
    await apiRequest("DELETE", "/api/push/unsubscribe", { endpoint: subscription.endpoint });
    await subscription.unsubscribe();
  }
  return save(userId, { ...savedChoice(userId), on: false });
}

export async function chooseKinds(userId: string, kinds: PushKind[]): Promise<NotificationChoice> {
  await subscribe(kinds);
  return save(userId, { on: true, kinds });
}

/** After signing in or starting the app: signs up again if this person had it on here. */
export async function resumeNotifications(userId: string): Promise<void> {
  const { on, kinds } = savedChoice(userId);
  if (on && canNotify() && Notification.permission === "granted") await subscribe(kinds);
}

/** This device's address at the push service, for signing out. */
export async function deviceEndpoint(): Promise<string | undefined> {
  if (!canNotify()) return undefined;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription())?.endpoint;
}

/** Has the server send a real one to this device. Throws with the part that did not work. */
export async function sendTest(): Promise<void> {
  const endpoint = await deviceEndpoint();
  if (!endpoint) throw new Error("This device is not signed up. Turn notifications off and on again.");
  await apiRequest("POST", "/api/push/test", { endpoint });
}
