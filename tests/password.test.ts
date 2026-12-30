import type { Server } from "http";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../server/db";
import { storage } from "../server/storage";
import { passwordResets, sessions } from "../shared/schema";
import { addDevice, connect, newAddress, newHousehold, settle, signUp, startApp, until, type Person } from "./helpers";

vi.hoisted(() => Object.assign(process.env, { RESEND_API_KEY: "test-key", EMAIL_FROM: "myRoommate <hello@example.com>", APP_URL: "https://home.example.com/" }));

let server: Server;
let url: string;
let port: number;
let ana: Person;
beforeAll(async () => void ({ server, url, port } = await startApp()));
afterAll(() => server.close());

// Stands in for Resend, and keeps what was sent.
const emails: { url: string; headers: any; to: string; from: string; subject: string; text: string }[] = [];
let answer = async () => new Response("{}");
const realFetch = globalThis.fetch;
beforeEach(async () => {
  ana = await signUp(url, "Ana");
  emails.length = 0;
  answer = async () => new Response("{}");
  vi.stubGlobal("fetch", async (address: string, init: RequestInit) => {
    emails.push({ url: address, headers: init.headers, ...JSON.parse(init.body as string) });
    return answer();
  });
});
afterEach(() => {
  vi.stubGlobal("fetch", realFetch);
  vi.useRealTimers();
});

const ask = (email: string, ip = newAddress()) => request(url).post("/api/forgot-password").set("X-Forwarded-For", ip).send({ email });
const choose = (token: string, password = "new-password", ip = newAddress()) =>
  request(url).post("/api/reset-password").set("X-Forwarded-For", ip).send({ token, password });
const signIn = (password: string) =>
  request(url).post("/api/login").set("X-Forwarded-For", newAddress()).send({ email: ana.email, password }).then((res) => res.status);
async function newToken(): Promise<string> {
  emails.length = 0;
  await ask(ana.email).expect(200);
  await until(() => expect(emails).toHaveLength(1));
  return new URL(emails[0].text.match(/https:\S+/)![0]).hash.slice(1);
}

describe("asking for a new password", () => {
  it("sends a short email with a link to this site", async () => {
    await request(url).post("/api/forgot-password").set({ "X-Forwarded-For": newAddress(), Host: "evil.example" }).send({ email: ` ${ana.email.toUpperCase()} ` }).expect(200);
    await until(() => expect(emails).toHaveLength(1));
    const [email] = emails;
    expect(email).toMatchObject({ url: "https://api.resend.com/emails", to: ana.email, from: "myRoommate <hello@example.com>" });
    expect(email.headers.Authorization).toBe("Bearer test-key");
    expect(email.text).toMatch(/\nhttps:\/\/home\.example\.com\/reset-password#[\w-]{43}\n/);
    expect(email.text).toMatch(/ignore this email/);
    expect(email.text).not.toMatch(/evil/);
  });

  it("answers the same, and as soon, whether or not there is an account", async () => {
    answer = () => new Promise(() => {}); // Resend never answers
    const known = await ask(ana.email).expect(200);
    const unknown = await ask("nobody@example.com").expect(200);
    expect(unknown.body).toEqual(known.body);
    const shape = ({ headers }: request.Response) => Object.keys(headers).filter((name) => !name.startsWith("ratelimit")).sort();
    expect(shape(unknown)).toEqual(shape(known));
    await until(() => expect(emails).toHaveLength(1));
    await settle(); // and none for nobody
    expect(emails.map(({ to }) => to)).toEqual([ana.email]);

    // Nothing is looked up before the answer, so there is nothing to time.
    const lookUp = vi.spyOn(storage, "createPasswordReset").mockReturnValue(new Promise(() => {}));
    await ask(ana.email).expect(200);
    lookUp.mockRestore();
  });

  it("keeps only a hash, and never writes the link in the log", async () => {
    const lines = [vi.spyOn(console, "log"), vi.spyOn(console, "error").mockImplementation(() => {})];
    answer = async () => new Response(`{"message":"no"}`, { status: 422 });
    const token = await newToken();
    await choose(token).expect(200);
    await choose(token).expect(400);
    await until(() => expect(JSON.stringify(lines.flatMap((line) => line.mock.calls))).toMatch(/Resend answered 422/));
    const log = JSON.stringify(lines.flatMap((line) => line.mock.calls));
    expect(log).toMatch(/POST \/api\/reset-password 200/);
    for (const secret of [token, ana.email, "new-password"]) expect(log).not.toContain(secret);
    for (const line of lines) line.mockRestore();

    const kept = await newToken();
    expect(JSON.stringify(await db.select().from(passwordResets))).not.toContain(kept);
  });

  it("is limited for a whole day for one caller, because a mail plan only has so many for everyone", async () => {
    const from = newAddress();
    for (let i = 0; i < 20; i++) await ask(`someone${i}@example.com`, from).expect(200);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 23 * 60 * 60_000 });
    expect((await ask(ana.email, from).expect(429)).body.message).toMatch(/tomorrow/);
    await ask(ana.email).expect(200); // from somewhere else
    vi.setSystemTime(Date.now() + 2 * 60 * 60_000);
    await ask(ana.email, from).expect(200);
  });

  it("is limited, for one caller and for one inbox", async () => {
    const statuses = async (tries: number, request: (i: number) => request.Test) => {
      const all = [];
      for (let i = 0; i < tries; i++) all.push((await request(i)).status);
      return all;
    };
    const inbox = await statuses(6, () => ask("busy@example.com"));
    expect([inbox[4], inbox[5]]).toEqual([200, 429]);
    expect(await statuses(6, () => ask("not an address"))).toEqual(Array(6).fill(400));
    const caller = newAddress();
    const asked = await statuses(21, (i) => ask(`person${i}@example.com`, caller));
    expect([asked[19], asked[20]]).toEqual([200, 429]);
    const guesser = newAddress();
    const guessed = await statuses(21, (i) => choose(`guess${i}`, "new-password", guesser));
    expect([guessed[19], guessed[20]]).toEqual([400, 429]);
  });
});

describe("the email after a password was changed", () => {
  const changed = () => emails.filter(({ subject }) => /was changed/.test(subject));

  it("goes out once, says what to do, and gives nothing away", async () => {
    const lines = [vi.spyOn(console, "log"), vi.spyOn(console, "error")];
    const token = await newToken();
    const caller = newAddress();
    await choose(token, "new-password", caller).expect(200);
    await choose(token, "another-password", caller).expect(400);
    await until(() => expect(changed()).toHaveLength(1));
    await settle(); // and not a second one
    expect(changed()).toHaveLength(1);
    const [{ to, text }] = changed();
    expect(to).toBe(ana.email);
    expect(text).toMatch(/was just changed.*nothing to do.*\n\nhttps:\/\/home\.example\.com\/forgot-password$/s);
    for (const secret of [token, "new-password", ana.email, caller]) expect(text).not.toContain(secret);
    const log = JSON.stringify(lines.flatMap((line) => line.mock.calls));
    for (const secret of [token, "new-password", ana.email, caller]) expect(log).not.toContain(secret);
    for (const line of lines) line.mockRestore();
  });

  it("does not go out when nothing was changed", async () => {
    const token = await newToken();
    await choose("made-up").expect(400);
    await choose(token, "short").expect(400);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61 * 60_000 });
    await choose(token).expect(400);
    await settle();
    expect(changed()).toEqual([]);
  });

  it("holds nobody up, and changes nothing when it cannot be sent", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const failures = [() => new Promise<Response>(() => {}), () => Promise.reject(new Error("offline")), async () => new Response("{}", { status: 500 })];
    for (const [i, failure] of failures.entries()) {
      answer = async () => new Response("{}");
      const token = await newToken();
      answer = failure;
      const { body } = await choose(token, `password-${i}`).expect(200);
      expect(body.id).toBe(ana.id);
      expect(await signIn(`password-${i}`)).toBe(200);
    }
    expect(JSON.stringify(quiet.mock.calls)).not.toContain(ana.email);
    quiet.mockRestore();
  });

  it("goes out even if something fails right after the change", async () => {
    const other = await signUp(url, "Ben");
    const token = await newToken();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = vi.spyOn(storage, "deletePushSubscription").mockRejectedValue(new Error("no"));
    await other.agent.post("/api/reset-password").send({ token, password: "new-password", endpoint: "https://push.example/ben" }).expect(500);
    for (const spy of [broken, quiet]) spy.mockRestore();
    expect(changed()).toHaveLength(1);
    expect(await signIn("new-password")).toBe(200);
  });
});

describe("choosing a new password", () => {
  it("works once, and signs the person in here", async () => {
    const token = await newToken();
    const { body, headers } = await choose(token).expect(200);
    expect(body).toMatchObject({ id: ana.id, email: ana.email });
    expect(JSON.stringify(body)).not.toMatch(/password/);
    await request(url).get("/api/user").set("Cookie", headers["set-cookie"][0].split(";")[0]).expect(200);
    expect([await signIn("correct-horse"), await signIn("new-password")]).toEqual([401, 200]);

    expect((await choose(token, "another-password").expect(400)).body.message).toMatch(/does not work any more/);
    expect(await signIn("another-password")).toBe(401);
  });

  it("works for only one of two tries at once", async () => {
    const token = await newToken();
    const tries = await Promise.all([choose(token, "first-password"), choose(token, "second-password")]);
    expect(tries.map(({ status }) => status).sort()).toEqual([200, 400]);
  });

  it("refuses a wrong link, a cancelled one, and one that is over an hour old", async () => {
    await choose("made-up").expect(400);
    const [first, second] = [await newToken(), await newToken()];
    await choose(first).expect(400);
    const now = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now: now + 60 * 60_000 + 1000 });
    await choose(second).expect(400);
    vi.setSystemTime(now + 59 * 60_000);
    await choose(second, "short").expect(400);
    await choose(second).expect(200);
  });

  it("signs out every other device, with its live connection and notifications", async () => {
    const { admin, member } = await newHousehold(url, "Eve", "Finn");
    ana = member;
    const phone = await request(url).post("/api/login").set("X-Forwarded-For", newAddress()).send({ email: ana.email, password: "correct-horse" }).expect(200);
    const cookies = [ana.cookie, phone.headers["set-cookie"][0].split(";")[0]];
    await Promise.all([addDevice(ana), addDevice(admin)]);
    const lines = cookies.map((Cookie) => connect(port, { Cookie }));
    expect(await Promise.all(lines.map(({ opened }) => opened))).toEqual([101, 101]);

    await choose(await newToken()).expect(200);
    expect(await Promise.all(lines.map(({ closed }) => closed))).toEqual([4001, 4001]);
    for (const Cookie of cookies) {
      await request(url).get("/api/user").set("Cookie", Cookie).expect(401);
      expect(await connect(port, { Cookie }).opened).toBe(401);
    }
    const theirs = (await db.select().from(sessions)).filter(({ sess }) => (sess as any).passport?.user === ana.id);
    expect(theirs).toHaveLength(1); // the one that was just made
    expect(await storage.getUserPushSubscriptions(ana.id)).toEqual([]);
    await admin.agent.get("/api/user").expect(200);
    expect(await storage.getUserPushSubscriptions(admin.id)).toHaveLength(1);
  });

  it("does not let in someone who was just signing in with the old password", async () => {
    const token = await newToken();
    const { getUserByEmail } = storage;
    const slow = vi.spyOn(storage, "getUserByEmail").mockImplementationOnce(async (email) => {
      const user = await getUserByEmail.call(storage, email);
      await choose(token).expect(200);
      return user;
    });
    expect(await signIn("correct-horse")).toBe(401);
    slow.mockRestore();
  });

  it("signs out whoever was using this device", async () => {
    const other = await signUp(url, "Ben");
    const endpoint = await addDevice(other);
    const token = await newToken();
    const { body } = await other.agent.post("/api/reset-password").send({ token, password: "new-password", endpoint }).expect(200);
    expect(body.id).toBe(ana.id);
    expect((await other.agent.get("/api/user").expect(200)).body.id).toBe(ana.id);
    expect(await storage.getUserPushSubscriptions(other.id)).toEqual([]);
  });
});
