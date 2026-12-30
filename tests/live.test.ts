import type { Server } from "http";
import net from "net";
import * as pushService from "../server/deliver";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Test } from "supertest";
import { storage } from "../server/storage";
import { allSent, bill, connect, countFromHere, newAddress, newHousehold, removeMember, settle, signUp, startApp, until } from "./helpers";

let server: Server;
let url: string;
let port: number;
let ours: Awaited<ReturnType<typeof newHousehold>>;
let theirs: Awaited<ReturnType<typeof newHousehold>>;

beforeAll(async () => {
  ({ server, url, port } = await startApp());
  ours = await newHousehold(url, "Ana", "Ben");
  theirs = await newHousehold(url, "Cleo", "Dov");
});
afterAll(() => server.close());

describe("live updates", () => {
  it("refuses people who are not signed in, not in a household, or on another site", async () => {
    const loner = await signUp(url, "Solo");
    expect(await connect(port, {}).opened).toBe(401);
    expect(await connect(port, { Cookie: loner.cookie }).opened).toBe(403);
    expect(await connect(port, { Cookie: ours.admin.cookie, Origin: "https://evil.example" }).opened).toBe(403);
  });

  it("answers whoever asks for any other line, hangs up, and is still there after that", async () => {
    // Someone who never hangs up on their side. `goes` breaks the line off instead, as a phone without a signal does.
    const ask = (target: string, goes = false) =>
      new Promise<string>((resolve) => {
        const line = net.connect({ port, host: "127.0.0.1", allowHalfOpen: true });
        let answer = "";
        line.on("data", (data) => (answer += data)).on("error", () => {}).on("end", () => resolve(answer.split("\r\n")[0]));
        line.write(`GET ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`, () => {
          if (goes) setTimeout(() => resolve(String(line.resetAndDestroy() && "")), 5);
        });
      });
    const lines = () => new Promise<number>((resolve) => server.getConnections((_error, count) => resolve(count)));
    const before = await lines();
    for (const target of ["/", "/not-ws", "/ws/", "/socket.io/?EIO=4", "//a:b", "http://[", "*"]) {
      expect([target, await ask(target)]).toEqual([target, "HTTP/1.1 404 Not Found"]);
      await ask(target, true);
    }
    expect(await ask("/ws")).toBe("HTTP/1.1 401 Unauthorized");
    await ask("/ws", true);
    await until(async () => expect(await lines()).toBeLessThanOrEqual(before));
    expect((await fetch(`${url}/api/forgot-password`)).status).toBe(200);
  });

  it("delivers a message to the household and nobody else", async () => {
    const ben = connect(port, { Cookie: ours.member.cookie });
    const cleo = connect(port, { Cookie: theirs.admin.cookie });
    expect(await ben.opened).toBe(101);
    expect(await cleo.opened).toBe(101);
    // Claiming to be in our household changes nothing.
    cleo.socket.send(JSON.stringify({ type: "connect", userId: ours.admin.id, householdId: ours.household.id }));
    await cleo.caughtUp();

    await ours.admin.agent.post("/api/messages").send({ content: "Dinner at 7" }).expect(200);
    await Promise.all([ben.caughtUp(), cleo.caughtUp()]);
    expect(ben.received.find((m) => m.type === "new_message")?.message.content).toBe("Dinner at 7");
    expect(JSON.stringify(cleo.received)).not.toContain("Dinner");
    ben.socket.close();
    cleo.socket.close();
  });

  it("tells the household about every change, and nobody else", async () => {
    const { admin, member } = await newHousehold(url, "Eve", "Finn");
    const finn = connect(port, { Cookie: member.cookie });
    const cleo = connect(port, { Cookie: theirs.admin.cookie });
    await Promise.all([finn.opened, cleo.opened]);
    const { agent } = admin;
    const change = async (what: string, request: Test) => {
      await finn.caughtUp();
      finn.received.length = 0;
      const { body } = await request.expect(200);
      await finn.caughtUp();
      expect(finn.received, `${request.method} ${request.url}`).toEqual([{ type: "changed", what }]);
      return body;
    };

    const chore = await change("chores", agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Bins" }));
    await change("chores", agent.patch(`/api/chores/${chore.id}`).send({ status: "done" }));
    await change("chores", agent.delete(`/api/chores/${chore.id}`).send({ repeats: false }));
    const saved = await change("bills", agent.post("/api/expenses").send(bill(admin.id, { [member.id]: 5 })));
    const [{ splits }] = (await agent.get("/api/expenses")).body;
    await change("bills", agent.patch(`/api/expense-splits/${splits[0].id}`).send({ settled: true }));
    await change("bills", agent.delete(`/api/expenses/${saved.id}`).send({ repeats: false, owed: 0 }));
    const event = await change("events", agent.post("/api/calendar").send({ id: crypto.randomUUID(), title: "Dinner", startDate: "2027-01-05T18:00:00Z" }));
    await change("events", agent.delete(`/api/calendar-events/${event.id}`));
    await change("members", agent.patch("/api/households/current").send({ name: "Elm Street" }));
    await change("members", agent.patch("/api/user").send({ firstName: "Evelyn" }));
    const { inviteCode } = (await agent.get("/api/households/current")).body;
    const gil = await signUp(url, "Gil");
    await change("members", gil.agent.post("/api/households/join").send({ inviteCode, isLastOne: false }));
    await change("members", agent.delete(`/api/households/members/${gil.id}`));

    await cleo.caughtUp();
    expect(cleo.received).toEqual([{ type: "connection_confirmed", home: theirs.household.id }]);
    finn.socket.close();
    cleo.socket.close();
  });

  it("keeps up to twenty lines open for each person, and has room again once one closes", async () => {
    const { admin, member } = await newHousehold(url, "Eve", "Finn");
    const open = (person: typeof admin) => connect(port, { Cookie: person.cookie });
    const lines = Array.from({ length: 20 }, () => open(admin));
    expect(await Promise.all(lines.map(({ opened }) => opened))).toEqual(Array(20).fill(101));
    expect(await open(admin).opened).toBe(429);
    const others = open(member);
    expect(await others.opened).toBe(101);
    lines[0].socket.close();
    await lines[0].closed;
    const again = await until(async () => {
      const line = open(admin);
      expect(await line.opened).toBe(101);
      return line;
    });
    for (const { socket } of [...lines, others, again]) socket.close();
  });

  it("uses the real name for typing, not the one in the message", async () => {
    const ana = connect(port, { Cookie: ours.admin.cookie });
    const ben = connect(port, { Cookie: ours.member.cookie });
    await Promise.all([ana.opened, ben.opened]);
    ana.socket.send(JSON.stringify({ type: "user_typing", userName: "Landlord", userId: "x" }));
    await until(() => expect(ben.received.find((m) => m.type === "user_typing")).toMatchObject({ userName: "Ana", userId: ours.admin.id }));
    await ana.caughtUp();
    expect(ana.received.some((m) => m.type === "user_typing")).toBe(false);
    ana.socket.close();
    ben.socket.close();
  });

  it("cuts someone off as soon as they are removed", async () => {
    const home = await newHousehold(url, "Eve", "Finn");
    const finn = connect(port, { Cookie: home.member.cookie });
    await finn.opened;
    await removeMember(home.admin, home.member);
    expect(await finn.closed).toBe(4001);
  });
});

describe("a live connection that opens at the wrong moment", () => {
  // Something happens after the first look at who this is, and before the connection counts.
  const during = async (cookie: string, happens: () => Promise<unknown>) => {
    const { getUserHousehold } = storage;
    const spy = vi.spyOn(storage, "getUserHousehold").mockImplementationOnce(async (id) => {
      const membership = await getUserHousehold.call(storage, id);
      await happens();
      return membership;
    });
    const line = connect(port, { Cookie: cookie });
    expect(await line.opened).toBe(101);
    spy.mockRestore();
    return line;
  };

  it("does not stay open for someone who has just been removed", async () => {
    const { member, household } = await newHousehold(url, "Eve", "Finn");
    const line = await during(member.cookie, () => storage.leaveHousehold(member.id, { home: household.id, isLastOne: false }));
    expect(await line.closed).toBe(4001);
  });

  it("does not stay open for someone who has just signed out", async () => {
    const { member } = await newHousehold(url, "Eve", "Finn");
    const line = await during(member.cookie, () => member.agent.post("/api/logout").expect(200));
    expect(await line.closed).toBe(4001);
  });

  it("stays open for everyone else", async () => {
    const line = await during(ours.member.cookie, async () => {});
    expect(await Promise.race([line.closed, settle(500)])).toBeUndefined();
    line.socket.close();
  });
});

describe("push notifications", () => {
  const device = (n: number) => ({ endpoint: `https://push.example/${n}`, keys: { p256dh: "key", auth: "auth" } });
  const send = vi.spyOn(pushService, "deliver");
  beforeEach(() => void send.mockReset().mockResolvedValue(201));

  it("gives the browser the public key only", async () => {
    const { body } = await ours.admin.agent.get("/api/push/public-key").expect(200);
    expect(body).toEqual({ publicKey: process.env.VAPID_PUBLIC_KEY });
  });

  it("reaches the rest of the household, not the sender", async () => {
    await ours.admin.agent.post("/api/push/subscribe").send(device(1)).expect(200);
    await ours.member.agent.post("/api/push/subscribe").send(device(2)).expect(200);
    await ours.admin.agent.post("/api/messages").send({ content: "Pizza?" }).expect(200);
    await allSent();
    expect(send.mock.calls.map(([subscription]) => subscription.endpoint)).toEqual([device(2).endpoint]);
    expect(JSON.parse(send.mock.calls[0][1])).toMatchObject({ title: "Ana", body: "Pizza?", url: "/messages" });
  });

  it("never names a day, which would be the server's day", async () => {
    await ours.member.agent.post("/api/push/subscribe").send(device(2)).expect(200);
    await ours.admin.agent.post("/api/calendar").send({ id: crypto.randomUUID(), title: "Dinner", startDate: "2026-12-30T01:00:00Z" }).expect(200);
    await allSent();
    expect(JSON.parse(send.mock.calls[0][1])).toMatchObject({ title: "New event", body: "Dinner" });
  });

  it("follows whoever signed in on the device last", async () => {
    await ours.member.agent.post("/api/push/subscribe").send(device(3)).expect(200);
    await theirs.member.agent.post("/api/push/subscribe").send(device(3)).expect(200);
    await ours.admin.agent.post("/api/messages").send({ content: "Private" }).expect(200);
    await allSent();
    expect(send.mock.calls.map(([s]) => s.endpoint)).not.toContain(device(3).endpoint);
  });

  it("only sends the kinds each device asked for, and keeps them for a day", async () => {
    const { admin, member } = await newHousehold(url, "Eve", "Finn");
    const kinds = ["chore", "expense"];
    await member.agent.post("/api/push/subscribe").send({ ...device(5), kinds }).expect(200);
    await member.agent.post("/api/push/subscribe").send({ ...device(6), kinds: ["message"] }).expect(200);
    const sentTo = async (request: Test) => {
      await countFromHere(send);
      await request.expect(200);
      await allSent();
      return send.mock.calls.map(([subscription]) => subscription.endpoint);
    };
    const { agent } = admin;
    expect(await sentTo(agent.post("/api/messages").send({ content: "Hi" }))).toEqual([device(6).endpoint]);
    expect(send.mock.calls[0][2]).toMatchObject({ TTL: 24 * 60 * 60 });
    expect(await sentTo(agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Bins", assignedTo: member.id }))).toEqual([device(5).endpoint]);
    expect(await sentTo(agent.post("/api/expenses").send(bill(admin.id, { [member.id]: 5 })))).toEqual([device(5).endpoint]);
    expect(await sentTo(agent.post("/api/calendar").send({ id: crypto.randomUUID(), title: "Dinner", startDate: "2027-01-05T18:00:00Z" }))).toEqual([]);
    expect(await sentTo(agent.delete(`/api/households/members/${member.id}`))).toEqual([]);
    await member.agent.post("/api/push/subscribe").send({ ...device(5), kinds: ["everything"] }).expect(400);
  });

  it("forgets one device when it is turned off or signed out, not the others", async () => {
    const me = await signUp(url, "Hugo");
    for (const n of [7, 8, 9]) await me.agent.post("/api/push/subscribe").send(device(n)).expect(200);
    const works = (n: number) => me.agent.post("/api/push/test").send({ endpoint: device(n).endpoint }).then((res) => res.status);
    await ours.admin.agent.delete("/api/push/unsubscribe").send({ endpoint: device(7).endpoint }).expect(200);
    expect(await works(7)).toBe(200);
    await me.agent.delete("/api/push/unsubscribe").send({ endpoint: device(7).endpoint }).expect(200);
    await me.agent.delete("/api/push/unsubscribe").send({}).expect(400);
    expect([await works(7), await works(8), await works(9)]).toEqual([404, 200, 200]);

    await me.agent.post("/api/logout").send({ endpoint: device(8).endpoint }).expect(200);
    await me.agent.post("/api/login").send({ email: me.email, password: "correct-horse" }).expect(200);
    expect([await works(8), await works(9)]).toEqual([404, 200]);
  });

  it("keeps ten devices for each person, and an eleventh replaces the one used longest ago", async () => {
    const { admin, member } = await newHousehold(url, "Eve", "Finn");
    const endpoint = (n: number) => `https://push.example/${member.id}/${n}`;
    const subscribe = (n: number) => member.agent.post("/api/push/subscribe").send({ ...device(0), endpoint: endpoint(n) }).expect(200);
    for (let n = 1; n <= 10; n++) await subscribe(n);
    await subscribe(1); // the app was opened there again
    await subscribe(11);
    await admin.agent.post("/api/messages").send({ content: "Hi" }).expect(200);
    await allSent();
    expect(send.mock.calls.map(([s]) => s.endpoint).sort()).toEqual([1, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(endpoint).sort());
    await Promise.all(Array.from({ length: 15 }, (_, i) => subscribe(20 + i)));
    expect(await storage.getUserPushSubscriptions(member.id)).toHaveLength(10);
  });

  it("does not take an address that is plainly not a push service", async () => {
    const { agent } = await signUp(url, "Mallory");
    for (const endpoint of ["https://localhost:5432/", "https://10.0.0.1/admin", "https://169.254.169.254/latest", "https://[::1]:8443/", "http://push.example/1"]) {
      await agent.post("/api/push/subscribe").send({ ...device(0), endpoint }).expect(400);
    }
  });

  it("limits how often someone can sign up a device or send a test, whatever address they call from", async () => {
    const { agent } = await signUp(url, "Mallory");
    const statuses = async (path: string, tries: number) => {
      const all: number[] = [];
      for (let i = 0; i < tries; i++) all.push((await agent.post(path).set("X-Forwarded-For", newAddress()).send(device(4))).status);
      return all;
    };
    const signUps = await statuses("/api/push/subscribe", 61);
    expect([signUps[59], signUps[60]]).toEqual([200, 429]);
    const tests = await statuses("/api/push/test", 11);
    expect([tests[9], tests[10]]).toEqual([200, 429]);
    await ours.member.agent.post("/api/push/subscribe").send(device(4)).expect(200); // other people are not held up
  });

  it("says which part of a test failed, and stops using a device the browser has dropped", async () => {
    const me = await signUp(url, "Gil");
    await me.agent.post("/api/push/subscribe").send(device(4)).expect(200);
    const test = () => me.agent.post("/api/push/test").send({ endpoint: device(4).endpoint });
    send.mockResolvedValueOnce(410);
    expect((await test().expect(502)).body.message).toMatch(/did not accept/);
    send.mockClear();
    expect((await test().expect(404)).body.message).toMatch(/not signed up/);
    expect(send).not.toHaveBeenCalled();
  });
});
