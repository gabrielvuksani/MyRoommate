import type { Server } from "http";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newHousehold, signUp, startApp } from "./helpers";

let server: Server;
let url: string;
let ours: Awaited<ReturnType<typeof newHousehold>>;
let theirs: Awaited<ReturnType<typeof newHousehold>>;

const listing = {
  title: "Sunny room",
  rent: 900,
  location: "1 Main St",
  city: "Toronto",
  availableFrom: "2027-01-01",
  roomType: "private",
  housingType: "apartment",
  contactInfo: "host@example.com",
};

beforeAll(async () => {
  ({ server, url } = await startApp());
  ours = await newHousehold(url, "Ana", "Ben");
  theirs = await newHousehold(url, "Cleo", "Dov");
});
afterAll(() => server.close());

describe("what other people can see", () => {
  it("shows strangers a listing without the host's private details", async () => {
    await ours.admin.agent.post("/api/roommate-listings").send(listing).expect(200);
    const { body } = await request(url).get("/api/roommate-listings").expect(200);
    const one = await request(url).get(`/api/roommate-listings/${body[0].id}`).expect(200);

    for (const creator of [body[0].creator, one.body.creator]) {
      expect(Object.keys(creator).sort()).toEqual(["firstName", "id", "lastName", "profileColor", "profileImageUrl"]);
    }
  });

  it("never sends password hashes, birth dates or phone numbers inside a household", async () => {
    const { agent, id } = ours.admin;
    await agent.post("/api/chores").send({ title: "Dishes", assignedTo: ours.member.id }).expect(200);
    await agent.post("/api/calendar").send({ title: "Dinner", startDate: "2027-01-05T18:00:00Z" }).expect(200);
    await agent.post("/api/messages").send({ content: "Hello" }).expect(200);
    await agent.post("/api/shopping").send({ name: "Milk" }).expect(200);
    await agent
      .post("/api/expenses")
      .send({ expense: { title: "Gas", amount: "10", paidBy: id }, splits: [{ userId: id, amount: "10.00" }] })
      .expect(200);

    const paths = ["households/current", "households/current/members", "chores", "calendar", "messages", "shopping", "expenses", "user"];
    for (const path of paths) {
      const { text } = await ours.member.agent.get(`/api/${path}`).expect(200);
      expect(text, path).not.toMatch(/password|verificationToken/);
      if (path !== "user") expect(text, path).not.toMatch(/dateOfBirth|phoneNumber/);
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
    const chore = (await us.post("/api/chores").send({ title: "Bins" }).expect(200)).body;
    const event = (await us.post("/api/calendar").send({ title: "Rent due", startDate: "2027-02-01" }).expect(200)).body;
    const item = (await us.post("/api/shopping").send({ name: "Bread" }).expect(200)).body;
    await us
      .post("/api/expenses")
      .send({ expense: { title: "Power", amount: 40, paidBy: ours.admin.id }, splits: [{ userId: ours.member.id, amount: 40 }] })
      .expect(200);
    const expense = (await us.get("/api/expenses")).body.find((e: any) => e.title === "Power");

    await stranger.patch(`/api/chores/${chore.id}`).send({ title: "Hacked" }).expect(404);
    await stranger.delete(`/api/chores/${chore.id}`).expect(404);
    await stranger.delete(`/api/calendar-events/${event.id}`).expect(404);
    await stranger.patch(`/api/shopping/${item.id}`).send({ completed: true }).expect(404);
    await stranger.patch(`/api/expense-splits/${expense.splits[0].id}`).send({ settled: true }).expect(404);
    await stranger.delete(`/api/expenses/${expense.id}`).expect(404);

    expect((await us.get("/api/chores")).body.find((c: any) => c.id === chore.id).title).toBe("Bins");
    expect((await us.get("/api/calendar")).body.some((e: any) => e.id === event.id)).toBe(true);
    expect((await us.get("/api/shopping")).body.find((i: any) => i.id === item.id).completed).toBe(false);
    expect((await us.get("/api/expenses")).body.find((e: any) => e.id === expense.id).splits[0].settled).toBe(false);
  });

  it("cannot be given our chores or bills", async () => {
    const outsider = theirs.member.id;
    await ours.admin.agent.post("/api/chores").send({ title: "Mop", assignedTo: outsider }).expect(400);
    await ours.admin.agent
      .post("/api/expenses")
      .send({ expense: { title: "Trap", amount: 5, paidBy: ours.admin.id }, splits: [{ userId: outsider, amount: 5 }] })
      .expect(400);
  });

  it("cannot receive a chore by having its household changed", async () => {
    const chore = (await ours.admin.agent.post("/api/chores").send({ title: "Sweep" }).expect(200)).body;
    await ours.admin.agent.patch(`/api/chores/${chore.id}`).send({ householdId: theirs.household.id, title: "Sweep up" }).expect(200);
    expect((await theirs.admin.agent.get("/api/chores")).body).toEqual([]);
  });
});

describe("listings", () => {
  it("can only be changed or removed by whoever posted them", async () => {
    const { id } = (await ours.member.agent.post("/api/roommate-listings").send(listing).expect(200)).body;
    await theirs.admin.agent.patch(`/api/roommate-listings/${id}`).send({ title: "Mine now" }).expect(404);
    await theirs.admin.agent.delete(`/api/roommate-listings/${id}`).expect(404);
    await ours.member.agent.patch(`/api/roommate-listings/${id}`).send({ title: "Sunnier room" }).expect(200);
    await ours.member.agent.delete(`/api/roommate-listings/${id}`).expect(200);
  });

  it("cannot mark themselves as verified or carry an SVG", async () => {
    const { body } = await ours.member.agent.post("/api/roommate-listings").send({ ...listing, verified: true }).expect(200);
    expect(body.verified).toBe(false);
    await ours.member.agent.post("/api/roommate-listings").send({ ...listing, images: ["data:image/svg+xml;base64,PHN2Zz4="] }).expect(400);
  });
});

describe("household admin", () => {
  it("is the only one who can delete the household", async () => {
    const home = await newHousehold(url, "Eve", "Finn");
    await home.member.agent.delete("/api/households/current").expect(403);
    await home.member.agent.get("/api/households/current").expect(200);
    await home.admin.agent.delete("/api/households/current").expect(200);
    await home.admin.agent.get("/api/households/current").expect(404);
  });

  it("removes a member and retires the old invite code", async () => {
    const home = await newHousehold(url, "Gus", "Hana");
    await home.member.agent.delete(`/api/households/members/${home.admin.id}`).expect(403);
    await home.admin.agent.delete(`/api/households/members/${home.member.id}`).expect(200);
    await home.member.agent.get("/api/chores").expect(404);
    await home.member.agent.post("/api/households/join").send({ inviteCode: home.household.inviteCode }).expect(404);
    expect((await home.member.agent.get("/api/user/kicked-status")).body.wasKicked).toBe(true);
  });
});

describe("your own account", () => {
  it("lets you change your name but not your email or verification", async () => {
    const me = await signUp(url, "Ivy");
    const { body } = await me.agent
      .patch("/api/user")
      .send({ firstName: "Ivana", email: "someone@else.com", idVerified: true })
      .expect(200);
    expect(body).toMatchObject({ firstName: "Ivana", email: me.email, idVerified: false });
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
});

describe("details people fill in", () => {
  it("are all kept", async () => {
    const { agent, id } = ours.admin;
    const event = { title: "Yoga", startDate: "2027-03-01T10:00:00Z", type: "workout", isRecurring: true, recurrencePattern: "weekly" };
    expect((await agent.post("/api/calendar").send(event).expect(200)).body).toMatchObject({ type: "workout", recurrencePattern: "weekly" });

    const expense = { title: "Taxi", amount: 12.5, paidBy: id, date: "2026-12-24", category: "transportation" };
    const saved = await agent.post("/api/expenses").send({ expense, splits: [{ userId: id, amount: 12.5 }] }).expect(200);
    expect(saved.body).toMatchObject({ amount: "12.50", date: "2026-12-24", category: "transportation" });

    const chore = await agent.post("/api/chores").send({ title: "Anyone", assignedTo: "" }).expect(200);
    expect(chore.body.assignedTo).toBeNull();
  });
});
