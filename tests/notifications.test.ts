import { beforeEach, describe, expect, it, vi } from "vitest";
import { chooseKinds, resumeNotifications, savedChoice, sendTest, turnOff, turnOn } from "../client/src/lib/notifications";

// A browser with a push service, as an ordinary tab and not an installed app.
let permission: NotificationPermission;
let subscription: { endpoint: string; options: object; toJSON: () => object; unsubscribe: () => Promise<boolean> } | null;
let answers: Record<string, () => Response>;
const calls: { method: string; path: string; body: any }[] = [];
const publicKey = Buffer.from("server key").toString("base64url");

const manager = {
  getSubscription: async () => subscription,
  subscribe: async ({ applicationServerKey }: { applicationServerKey: Uint8Array }) =>
    (subscription = {
      endpoint: "https://push.example/this-device",
      options: { applicationServerKey: applicationServerKey.buffer },
      toJSON: () => ({ endpoint: "https://push.example/this-device", keys: { p256dh: "k", auth: "a" } }),
      unsubscribe: async () => ((subscription = null), true),
    }),
};
const registration = { pushManager: manager };

beforeEach(() => {
  permission = "granted";
  subscription = null;
  calls.length = 0;
  answers = { "/api/push/public-key": () => Response.json({ publicKey }) };
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
  const Notification = { requestPermission: async () => permission, get permission() { return permission; } };
  vi.stubGlobal("Notification", Notification);
  vi.stubGlobal("window", { PushManager: {}, Notification });
  vi.stubGlobal("navigator", {
    serviceWorker: { register: async () => registration, ready: Promise.resolve(registration), getRegistration: async () => registration },
  });
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    calls.push({ method: init.method ?? "GET", path, body: init.body && JSON.parse(init.body as string) });
    return answers[path]?.() ?? Response.json({ success: true });
  });
});
const sent = (path: string) => calls.filter((call) => call.path === path).map((call) => call.body);

describe("notifications on this device", () => {
  it("are off until someone turns them on, in any browser with push", async () => {
    await resumeNotifications("ana");
    expect(calls).toEqual([]);
    expect(await turnOn("ana")).toMatchObject({ on: true });
    expect(sent("/api/push/subscribe")).toEqual([
      expect.objectContaining({ endpoint: "https://push.example/this-device", kinds: ["message", "chore", "expense", "calendar", "household"] }),
    ]);
  });

  it("stay off after a restart once turned off", async () => {
    await turnOn("ana");
    await turnOff("ana");
    expect(calls.at(-1)).toEqual({ method: "DELETE", path: "/api/push/unsubscribe", body: { endpoint: "https://push.example/this-device" } });
    expect(subscription).toBeNull();

    calls.length = 0;
    await resumeNotifications("ana");
    expect(calls).toEqual([]);
  });

  it("stay on, and say so, when turning them off did not work", async () => {
    await turnOn("ana");
    answers["/api/push/unsubscribe"] = () => new Response("", { status: 500 });
    await expect(turnOff("ana")).rejects.toThrow();
    expect(savedChoice("ana").on).toBe(true);
    expect(subscription).not.toBeNull();
  });

  it("remember the chosen kinds and tell the server", async () => {
    await turnOn("ana");
    await chooseKinds("ana", ["chore"]);
    expect(sent("/api/push/subscribe").at(-1)).toMatchObject({ kinds: ["chore"] });
    await turnOff("ana");
    await turnOn("ana");
    expect(sent("/api/push/subscribe").at(-1)).toMatchObject({ kinds: ["chore"] });
    calls.length = 0;
    await resumeNotifications("ana");
    expect(sent("/api/push/subscribe")).toEqual([expect.objectContaining({ kinds: ["chore"] })]);
  });

  it("do not start for the next person who signs in here", async () => {
    await turnOn("ana");
    calls.length = 0;
    await resumeNotifications("ben");
    expect(calls).toEqual([]);
  });

  it("say what is in the way", async () => {
    permission = "denied";
    await expect(turnOn("ana")).rejects.toThrow(/blocked/);
    permission = "granted";
    answers["/api/push/public-key"] = () => Response.json({ publicKey: null });
    await expect(turnOn("ana")).rejects.toThrow(/server does not send/);
    expect(savedChoice("ana").on).toBe(false);
  });

  it("never pass a test the server could not send", async () => {
    await expect(sendTest()).rejects.toThrow(/not signed up/);
    await turnOn("ana");
    answers["/api/push/test"] = () => Response.json({ message: "The push service did not accept it." }, { status: 502 });
    await expect(sendTest()).rejects.toThrow("The push service did not accept it.");
    delete answers["/api/push/test"];
    await sendTest();
    expect(sent("/api/push/test").at(-1)).toEqual({ endpoint: "https://push.example/this-device" });
  });
});
