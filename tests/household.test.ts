import type { Server } from "http";
import request from "supertest";
import { db } from "../server/db";
import { householdMembers } from "../shared/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bill, connect, moveIn, newHousehold, settle, signUp, startApp, type Person } from "./helpers";

let server: Server;
let url: string;
let port: number;
beforeAll(async () => void ({ server, url, port } = await startApp()));
afterAll(() => server.close());

const current = async (person: Person) => (await person.agent.get("/api/households/current").expect(200)).body;
const roles = async (person: Person) => Object.fromEntries((await current(person)).members.map((m: any) => [m.userId, m.role]));
const join = (person: Person, inviteCode: string, more = {}) =>
  person.agent.post("/api/households/join").send({ inviteCode, ...more });

describe("leaving a household", () => {
  it("hands the admin role to whoever has lived there longest, and changes the code", async () => {
    const { admin, member, household } = await newHousehold(url, "Ana", "Ben");
    const cleo = await signUp(url, "Cleo");
    await join(cleo, household.inviteCode).expect(200);

    await admin.agent.post("/api/households/leave").send({}).expect(200);
    expect(await roles(member)).toEqual({ [member.id]: "admin", [cleo.id]: "member" });
    await join(admin, household.inviteCode).expect(404);

    const { inviteCode } = await current(member);
    await cleo.agent.post("/api/households/leave").send({}).expect(200);
    expect((await current(member)).inviteCode).not.toBe(inviteCode);
    expect(await roles(member)).toEqual({ [member.id]: "admin" });
  });

  it("works the same way when moving to another home or starting one", async () => {
    const first = await newHousehold(url, "Ana", "Ben");
    const second = await newHousehold(url, "Cleo", "Dov");
    await join(first.admin, second.household.inviteCode).expect(200);
    expect(await roles(first.member)).toEqual({ [first.member.id]: "admin" });
    expect((await roles(second.admin))[first.admin.id]).toBe("member");

    await second.admin.agent.post("/api/households").send({ name: "Fresh start", timeZone: "America/Toronto" }).expect(200);
    expect(await roles(second.member)).toEqual({ [second.member.id]: "admin", [first.admin.id]: "member" });
    expect(await roles(second.admin)).toEqual({ [second.admin.id]: "admin" });
  });

  it("deletes the household with the last person, only once they have confirmed", async () => {
    const elsewhere = await newHousehold(url, "Cleo", "Dov");
    const ways: ((person: Person, more: object) => request.Test)[] = [
      (person, more) => person.agent.post("/api/households/leave").send(more),
      (person, more) => person.agent.post("/api/households").send({ name: "Next", timeZone: "America/Toronto", ...more }),
      (person, more) => join(person, elsewhere.household.inviteCode, more),
    ];
    const { admin, member } = await newHousehold(url, "Ana", "Ben");
    const late = await signUp(url, "Late");
    for (const go of ways) {
      await moveIn(admin, member);
      await admin.agent.post("/api/expenses").send(bill(admin.id, { [member.id]: 5 })).expect(200);
      await admin.agent.post("/api/messages").send({ content: "Bye" }).expect(200);
      await admin.agent.post("/api/households/leave").send({}).expect(200);
      const { id, inviteCode } = await current(member);

      const refused = await go(member, {}).expect(409);
      expect(refused.body.message).toMatch(/deletes the household and everything in it/);
      expect((await current(member)).id).toBe(id);

      await go(member, { confirmDelete: true }).expect(200);
      await join(late, inviteCode).expect(404);
    }
  });

  it("tells the people who stay, straight away", async () => {
    const { admin, member } = await newHousehold(url, "Ana", "Ben");
    const ben = connect(port, { Cookie: member.cookie });
    await ben.opened;
    await admin.agent.post("/api/households/leave").send({}).expect(200);
    await settle();
    expect(ben.received).toContainEqual({ type: "changed", what: "members" });
    ben.socket.close();
  });

  it("cannot leave someone in two homes, whatever the code does", async () => {
    const { member } = await newHousehold(url, "Ana", "Ben");
    const other = await newHousehold(url, "Cleo", "Dov");
    await expect(db.insert(householdMembers).values({ householdId: other.household.id, userId: member.id })).rejects.toThrow();
  });

  it("does not hold an old removal against someone who has found a new home", async () => {
    const { admin, member } = await newHousehold(url, "Ana", "Ben");
    const other = await newHousehold(url, "Cleo", "Dov");
    await admin.agent.delete(`/api/households/members/${member.id}`).expect(200);
    expect((await member.agent.get("/api/user")).body.wasKickedFromHousehold).toBe(true);
    await join(member, other.household.inviteCode).expect(200);
    expect((await member.agent.get("/api/user")).body.wasKickedFromHousehold).toBe(false);
  });
});

describe("signing in", () => {
  it("treats every spelling of an email as the same account", async () => {
    const details = { password: "correct-horse", firstName: "Ana", lastName: "Tester", profileColor: "purple" };
    const { body } = await request(url).post("/api/register").send({ ...details, email: " Ana@Example.COM " }).expect(201);
    expect(body).toMatchObject({ email: "ana@example.com", profileColor: "purple" });
    await request(url).post("/api/login").send({ email: "ANA@example.com ", password: details.password }).expect(200);
    await request(url).post("/api/register").send({ ...details, email: "ana@example.com" }).expect(400);
  });

  it("needs a new password of 8 to 128 characters, and names that are not blank", async () => {
    const person = { email: "new@example.com", password: "12345678", firstName: "New", lastName: "Person" };
    const tryWith = (changes: object) => request(url).post("/api/register").send({ ...person, ...changes });
    await tryWith({ password: "1234567" }).expect(400);
    await tryWith({ password: "x".repeat(129) }).expect(400);
    await tryWith({ firstName: "  " }).expect(400);
    await tryWith({}).expect(201);
    // Signing in only says whether it matched, never how long it should be.
    const { body } = await request(url).post("/api/login").send({ email: person.email, password: "short" }).expect(401);
    expect(body.message).toBe("Invalid email or password");
  });

  it("lasts while people keep using the app", async () => {
    const ana = await signUp(url, "Ana");
    const { headers } = await ana.agent.get("/api/user").expect(200);
    expect(headers["set-cookie"][0]).toMatch(/^sessionId=.*Expires=/);
  });
});

describe("signing out", () => {
  it("ends that session's live connections and leaves other devices alone", async () => {
    const { admin, member } = await newHousehold(url, "Ana", "Ben");
    const phone = await request(url).post("/api/login").send({ email: member.email, password: "correct-horse" }).expect(200);
    const tabs = [connect(port, { Cookie: member.cookie }), connect(port, { Cookie: member.cookie })];
    const otherDevice = connect(port, { Cookie: phone.headers["set-cookie"][0].split(";")[0] });
    expect(await Promise.all([...tabs, otherDevice].map((c) => c.opened))).toEqual([101, 101, 101]);

    await member.agent.post("/api/logout").expect(200);
    expect(await Promise.all(tabs.map((tab) => Promise.race([tab.closed, settle(1000)])))).toEqual([4001, 4001]);
    await admin.agent.post("/api/messages").send({ content: "Still private" }).expect(200);
    await settle();
    expect(JSON.stringify(tabs.map((tab) => tab.received))).not.toContain("Still private");
    expect(JSON.stringify(otherDevice.received)).toContain("Still private");
    otherDevice.socket.close();
  });
});

describe("every answer", () => {
  it("carries the standard safety headers", async () => {
    for (const path of ["/api/roommate-listings", "/api/nothing-here"]) {
      const { headers } = await request(url).get(path);
      expect(headers).toMatchObject({
        "x-frame-options": "DENY",
        "x-content-type-options": "nosniff",
        "referrer-policy": "same-origin",
      });
    }
  });
});
