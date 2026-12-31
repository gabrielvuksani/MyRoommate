import type { Server } from "http";
import request from "supertest";
import { db } from "../server/db";
import { messages, sessions } from "../shared/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bill, deleteHome, join, newAddress, newHousehold, removeMember, signUp, startApp } from "./helpers";

let server: Server;
let url: string;
let ours: Awaited<ReturnType<typeof newHousehold>>;
let theirs: Awaited<ReturnType<typeof newHousehold>>;

beforeAll(async () => {
  ({ server, url } = await startApp());
  ours = await newHousehold(url, "Ana", "Ben");
  theirs = await newHousehold(url, "Cleo", "Dov");
});
afterAll(() => server.close());

describe("what other people can see", () => {
  it("never sends password hashes, and an email only for people who live there", async () => {
    const { agent, id } = ours.admin;
    await agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Dishes", assignedTo: ours.member.id }).expect(200);
    await agent.post("/api/calendar").send({ id: crypto.randomUUID(), title: "Dinner", startDate: "2027-01-05T18:00:00Z" }).expect(200);
    await agent.post("/api/messages").send({ content: "Hello" }).expect(200);
    await agent.post("/api/expenses").send(bill(id, { [id]: "10.00" })).expect(200);

    const paths = ["households/current", "chores", "calendar", "messages", "expenses", "user"];
    for (const path of paths) {
      const { text } = await ours.member.agent.get(`/api/${path}`).expect(200);
      expect(text, path).not.toMatch(/password/);
      if (path !== "households/current" && path !== "user") expect(text, path).not.toMatch(/email|@example\.com/);
    }
  });

  it("needs a sign-in for household data", async () => {
    for (const path of ["chores", "expenses", "messages", "calendar", "households/current"]) {
      await request(url).get(`/api/${path}`).expect(401);
    }
  });
});

describe("other households", () => {
  it("cannot change or delete our things", async () => {
    const us = ours.admin.agent;
    const stranger = theirs.admin.agent;
    const chore = (await us.post("/api/chores").send({ id: crypto.randomUUID(), title: "Bins" }).expect(200)).body;
    const event = (await us.post("/api/calendar").send({ id: crypto.randomUUID(), title: "Rent due", startDate: "2027-02-01" }).expect(200)).body;
    await us.post("/api/expenses").send(bill(ours.admin.id, { [ours.member.id]: 40 }, { title: "Power" })).expect(200);
    const expense = (await us.get("/api/expenses")).body.find((e: any) => e.title === "Power");

    await stranger.patch(`/api/chores/${chore.id}`).send({ title: "Hacked" }).expect(404);
    await stranger.delete(`/api/chores/${chore.id}`).send({ repeats: false }).expect(404);
    await stranger.delete(`/api/calendar-events/${event.id}`).expect(404);
    await stranger.patch(`/api/expense-splits/${expense.splits[0].id}`).send({ settled: true }).expect(404);
    await stranger.delete(`/api/expenses/${expense.id}`).send({ repeats: false, owed: 4000 }).expect(404);

    expect((await us.get("/api/chores")).body.find((c: any) => c.id === chore.id).title).toBe("Bins");
    expect((await us.get("/api/calendar")).body.some((e: any) => e.id === event.id)).toBe(true);
    expect((await us.get("/api/expenses")).body.find((e: any) => e.id === expense.id).splits[0].settled).toBe(false);
  });

  it("cannot read our things", async () => {
    const us = ours.admin.agent;
    await us.post("/api/chores").send({ id: crypto.randomUUID(), title: "Ours only" }).expect(200);
    await us.post("/api/calendar").send({ id: crypto.randomUUID(), title: "Ours only", startDate: "2027-02-01" }).expect(200);
    await us.post("/api/messages").send({ content: "Ours only" }).expect(200);
    await us.post("/api/expenses").send(bill(ours.admin.id, { [ours.member.id]: 40 }, { title: "Ours only" })).expect(200);
    for (const path of ["chores", "calendar", "messages", "expenses"]) {
      expect((await us.get(`/api/${path}`).expect(200)).text, path).toContain("Ours only");
      expect((await theirs.admin.agent.get(`/api/${path}`).expect(200)).text, path).not.toContain("Ours only");
    }
    expect((await theirs.admin.agent.get("/api/balance").expect(200)).body).toEqual({ owedToYouCents: 0, youOweCents: 0 });
  });

  it("cannot be given our chores or bills", async () => {
    const outsider = theirs.member.id;
    await ours.admin.agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Mop", assignedTo: outsider }).expect(400);
    await ours.admin.agent.post("/api/expenses").send(bill(ours.admin.id, { [outsider]: 5 })).expect(400);
    await ours.admin.agent.post("/api/expenses").send(bill(outsider, { [ours.admin.id]: 5 })).expect(400);
  });

  it("cannot receive a chore by having its household changed", async () => {
    const chore = (await ours.admin.agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Sweep" }).expect(200)).body;
    await ours.admin.agent.patch(`/api/chores/${chore.id}`).send({ householdId: theirs.household.id, title: "Sweep up" }).expect(400);
    expect((await ours.admin.agent.get("/api/chores")).body.find((c: any) => c.id === chore.id).title).toBe("Sweep");
    expect((await theirs.admin.agent.get("/api/chores")).body).toEqual([]);
  });
});

describe("household admin", () => {
  it("is the only one who can delete the household", async () => {
    const home = await newHousehold(url, "Eve", "Finn");
    expect((await deleteHome(home.member, 409)).body.message).toMatch(/Only an admin/);
    await home.member.agent.get("/api/households/current").expect(200);
    await deleteHome(home.admin);
    await home.admin.agent.get("/api/households/current").expect(404);
  });

  it("removes a member and retires the old invite code", async () => {
    const home = await newHousehold(url, "Gus", "Hana");
    expect((await removeMember(home.member, home.admin, 409)).body.message).toMatch(/Only an admin/);
    await removeMember(home.admin, home.member);
    await home.member.agent.get("/api/chores").expect(404);
    await join(home.member, home.household.inviteCode, {}, 404);
    expect((await home.member.agent.get("/api/user")).body.wasKickedFromHousehold).toBe(true);
  });
});

describe("your own account", () => {
  it("lets you change your name but not your email or your photo's address", async () => {
    const me = await signUp(url, "Ivy");
    const { body } = await me.agent
      .patch("/api/user")
      .send({ firstName: "Ivana", email: "someone@else.com", profileImageUrl: "https://elsewhere.example/me.jpg" })
      .expect(200);
    expect(body).toMatchObject({ firstName: "Ivana", email: me.email, profileImageUrl: null });
  });

  it("slows down password guessing", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) {
      const res = await request(url).post("/api/login").set("X-Forwarded-For", "203.0.113.9").send({ email: ours.admin.email, password: "nope" });
      statuses.push(res.status);
    }
    expect(statuses[0]).toBe(401);
    expect(statuses.at(-1)).toBe(429);
  });

  it("limits how often one address can sign in, also with the right password, and leaves the account open to everyone else", async () => {
    const from = newAddress();
    const signIn = async (address: string) => (await request(url).post("/api/login").set("X-Forwarded-For", address).send({ email: ours.member.email, password: "correct-horse" })).status;
    const statuses: number[] = [];
    for (let i = 0; i < 61; i++) statuses.push(await signIn(from));
    expect(statuses).toEqual([...Array(60).fill(200), 429]);
    expect(await signIn(newAddress())).toBe(200);
  });

  it("writes nothing down for someone who signs out without being signed in", async () => {
    const rows = () => db.$count(sessions);
    const before = await rows();
    for (let i = 0; i < 3; i++) await request(url).post("/api/logout").expect(200);
    expect(await rows()).toBe(before);
  });

  it("limits how many accounts and homes can be made from one address, also when each one works", async () => {
    const [from, cleo] = [newAddress(), await signUp(url, "Cleo")];
    const many = (i: number) => ({ email: `many${i}@example.com`, password: "correct-horse", firstName: "Many", lastName: "Tester" });
    const [accounts, homes]: number[][] = [[], []];
    for (let i = 0; i < 21; i++) accounts.push((await request(url).post("/api/register").set("X-Forwarded-For", from).send(many(i))).status);
    expect(accounts).toEqual([...Array(20).fill(201), 429]);
    let home = "none";
    for (let i = 0; i < 21; i++) {
      const { status, body } = await cleo.agent.post("/api/households").set({ "X-Forwarded-For": from, "X-Home": home })
        .send({ name: "One more", timeZone: "UTC", isLastOne: home !== "none" }); // each replaces the one before
      homes.push(status);
      home = body.id;
    }
    expect(homes).toEqual([...Array(20).fill(200), 429]);
    await signUp(url, "Dee"); // from somewhere else
  });

  it("limits how much one person can add, whatever it is, and nobody else who lives there", async () => {
    const { admin: eve, member: finn } = await newHousehold(url, "Eve", "Finn");
    const add = {
      messages: () => ({ content: "Hi" }),
      chores: () => ({ id: crypto.randomUUID(), title: "Dishes" }),
      calendar: () => ({ id: crypto.randomUUID(), title: "Dinner", startDate: "2027-01-05T18:00:00Z" }),
      expenses: () => bill(eve.id, { [eve.id]: "10.00" }),
    };
    const kinds = Object.keys(add) as (keyof typeof add)[];
    for (const kind of kinds) await eve.agent.post(`/api/${kind}`).send(add[kind]()).expect(200);
    const { id } = (await eve.agent.get("/api/chores").expect(200)).body[0];
    for (let i = kinds.length; i < 300; i += 37) {
      await Promise.all(Array.from({ length: 37 }, () => eve.agent.post("/api/messages").send(add.messages()).expect(200)));
    }
    for (const kind of kinds) await eve.agent.post(`/api/${kind}`).send(add[kind]()).expect(429);
    await eve.agent.patch(`/api/chores/${id}`).send({ status: "done" }).expect(429); // would add the next one, if it repeats
    await finn.agent.post("/api/messages").send(add.messages()).expect(200);
  });
});

describe("chat history", () => {
  it("can be read back a page at a time, and only at home", async () => {
    const { id: householdId } = ours.household;
    const sameMoment = new Date("2026-12-01T12:00:00Z");
    await db.insert(messages).values({
      householdId: theirs.household.id, userId: theirs.admin.id, content: "Theirs", createdAt: new Date("2026-11-01T12:00:00Z"),
    });
    await db.insert(messages).values(
      Array.from({ length: 120 }, (_, i) => ({ householdId, userId: ours.admin.id, content: `Old ${i}`, createdAt: sameMoment })),
    );
    const { agent } = ours.member;
    const seen: any[] = [];
    let page: any[] = (await agent.get("/api/messages").expect(200)).body;
    while (page.length > 0) {
      seen.unshift(...page);
      const before = page[0].id;
      expect((await theirs.admin.agent.get(`/api/messages?before=${before}`).expect(200)).body).toEqual([]);
      page = (await agent.get(`/api/messages?before=${before}`).expect(200)).body;
    }
    expect(seen.filter((message) => message.content.startsWith("Old"))).toHaveLength(120);
    expect(new Set(seen.map((message) => message.id)).size).toBe(seen.length);
    expect(seen.map((message) => message.createdAt)).toEqual(seen.map((message) => message.createdAt).sort());
  });

  it("refuses a message over the limit with a reason", async () => {
    const { body } = await ours.admin.agent.post("/api/messages").send({ content: "x".repeat(5001) }).expect(400);
    expect(body.message).toMatch(/up to 5000 characters/);
    await ours.admin.agent.post("/api/messages").send({ content: "가".repeat(5000) }).expect(200); // three bytes each
  });
});

describe("details people fill in", () => {
  it("are all kept", async () => {
    const { agent } = ours.admin;
    const event = { id: crypto.randomUUID(), title: "Yoga", startDate: "2027-03-01T10:00:00Z", type: "workout", repeats: "biweekly", reminder: "1week" };
    expect((await agent.post("/api/calendar").send(event).expect(200)).body).toMatchObject({ ...event, startDate: "2027-03-01T10:00:00.000Z" });

    const chore = { id: crypto.randomUUID(), title: "Anyone", assignedTo: "", status: "doing", priority: "high", dueDate: "2027-03-01T10:00:00.000Z", repeats: "biweekly", reminder: "2hours" };
    const saved = await agent.post("/api/chores").send(chore).expect(200);
    expect(saved.body).toMatchObject({ ...chore, assignedTo: null });

    // Changing one thing leaves the rest alone.
    const renamed = await agent.patch(`/api/chores/${saved.body.id}`).send({ title: "Someone" }).expect(200);
    expect(renamed.body).toMatchObject({ ...chore, assignedTo: null, title: "Someone" });
  });

  it("keep the moment a chore was finished, until it is reopened", async () => {
    const { agent } = ours.admin;
    const { id, completedAt } = (await agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Windows" }).expect(200)).body;
    expect(completedAt).toBeNull();
    const change = async (updates: object) => (await agent.patch(`/api/chores/${id}`).send(updates).expect(200)).body.completedAt;
    const finished = await change({ status: "done" });
    expect(Math.abs(Date.now() - Date.parse(finished))).toBeLessThan(60_000);
    expect(await change({ status: "done" })).toBe(finished);
    expect(await change({ title: "All windows" })).toBe(finished);
    expect(await change({ status: "todo" })).toBeNull();
  });

  it("make sense together: an event ends after it starts, with guests who live there", async () => {
    const { agent, id } = ours.admin;
    const event = (more: object) => agent.post("/api/calendar").send({ id: crypto.randomUUID(), title: "Dinner", startDate: "2027-01-05T18:00:00Z", ...more });
    expect((await event({ endDate: "2027-01-05T17:59:00Z" }).expect(400)).body.message).toBe("The end is before the start");
    await event({ attendees: [id, theirs.admin.id] }).expect(400);
    await event({ endDate: "2027-01-05T18:00:00Z", attendees: [id, ours.member.id] }).expect(200);
    await event({ endDate: null, attendees: null }).expect(200);
  });

  it("are refused when the name is unknown", async () => {
    const { agent } = ours.admin;
    await agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Mop", completedAt: "2026-01-01" }).expect(400);
    await agent.post("/api/calendar").send({ id: crypto.randomUUID(), title: "Dinner", startDate: "2027-01-05T18:00:00Z", eventType: "social" }).expect(400);
    await agent.post("/api/calendar").send({ id: crypto.randomUUID(), title: "Dinner", startDate: null }).expect(400);
    // The color ends up in the styles of everyone's calendar.
    for (const [color, status] of [["#10B981", 200], [null, 200], ["red", 400], ["#fff", 400], ["#10B981;background:url(//evil.test)", 400]]) {
      const { body } = await agent.post("/api/calendar").send({ id: crypto.randomUUID(), title: "Dinner", startDate: "2027-01-05T18:00:00Z", color }).expect(Number(status));
      if (status === 200) expect(body.color).toBe(color);
    }
  });
});
