import type { Server } from "http";
import request from "supertest";
import { db } from "../server/db";
import { householdMembers } from "../shared/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bill, connect, createHome, join, leave, moveIn, newHousehold, removeMember, settle, signUp, startApp, type Person } from "./helpers";

let server: Server;
let url: string;
let port: number;
beforeAll(async () => void ({ server, url, port } = await startApp()));
afterAll(() => server.close());

const current = async (person: Person) => (await person.agent.get("/api/households/current").expect(200)).body;
const roles = async (person: Person) => Object.fromEntries((await current(person)).members.map((m: any) => [m.userId, m.role]));

describe("leaving a household", () => {
  it("hands the admin role to whoever has lived there longest, and changes the code", async () => {
    const { admin, member, household } = await newHousehold(url, "Ana", "Ben");
    const cleo = await signUp(url, "Cleo");
    await join(cleo, household.inviteCode);

    await leave(admin);
    expect(await roles(member)).toEqual({ [member.id]: "admin", [cleo.id]: "member" });
    await join(admin, household.inviteCode, {}, 404);

    const { inviteCode } = await current(member);
    await leave(cleo);
    expect((await current(member)).inviteCode).not.toBe(inviteCode);
    expect(await roles(member)).toEqual({ [member.id]: "admin" });
  });

  it("works the same way when moving to another home or starting one", async () => {
    const first = await newHousehold(url, "Ana", "Ben");
    const second = await newHousehold(url, "Cleo", "Dov");
    await join(first.admin, second.household.inviteCode);
    expect(await roles(first.member)).toEqual({ [first.member.id]: "admin" });
    expect((await roles(second.admin))[first.admin.id]).toBe("member");

    await createHome(second.admin, { name: "Fresh start" });
    expect(await roles(second.member)).toEqual({ [second.member.id]: "admin", [first.admin.id]: "member" });
    expect(await roles(second.admin)).toEqual({ [second.admin.id]: "admin" });
  });

  it("deletes the household with the last person, only once they have confirmed", async () => {
    const elsewhere = await newHousehold(url, "Cleo", "Dov");
    const ways = [leave, createHome, (person: Person, more: object, status?: number) => join(person, elsewhere.household.inviteCode, more, status)];
    const { admin, member } = await newHousehold(url, "Ana", "Ben");
    const late = await signUp(url, "Late");
    for (const go of ways) {
      await moveIn(admin, member);
      await admin.agent.post("/api/expenses").send(bill(admin.id, { [member.id]: 5 })).expect(200);
      await admin.agent.post("/api/messages").send({ content: "Bye" }).expect(200);
      await leave(admin);
      const { id, inviteCode } = await current(member);

      const refused = await go(member, {}, 409);
      expect(refused.body.message).toMatch(/deletes the household and everything in it/);
      expect((await current(member)).id).toBe(id);

      await go(member, { confirmDelete: true });
      await join(late, inviteCode, {}, 404);
    }
  });

  it("tells the people who stay, straight away", async () => {
    const { admin, member } = await newHousehold(url, "Ana", "Ben");
    const ben = connect(port, { Cookie: member.cookie });
    await ben.opened;
    await leave(admin);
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
    await removeMember(admin, member);
    expect((await member.agent.get("/api/user")).body.wasKickedFromHousehold).toBe(true);
    await join(member, other.household.inviteCode);
    expect((await member.agent.get("/api/user")).body.wasKickedFromHousehold).toBe(false);
  });
});

describe("saying yes to something that cannot be taken back", () => {
  /** Everything someone may have been asked on another device, while they were looking at this home, or at none. */
  const answers = (home: string | null, someone: string, inviteCode: string) => ({
    leave: ["post", "/api/households/leave", { home, confirmDelete: true }],
    join: ["post", "/api/households/join", { home, inviteCode, confirmDelete: true }],
    create: ["post", "/api/households", { home, name: "New", timeZone: "UTC", confirmDelete: true }],
    delete: ["delete", "/api/households/current", { home }],
    remove: ["delete", `/api/households/members/${someone}`, { home }],
    account: ["delete", "/api/user", { home, password: "correct-horse", confirmDelete: true }],
  }) as const;

  it("counts only for the home it was given for", async () => {
    const [ana, ben, cleo] = [await signUp(url, "Ana"), await signUp(url, "Ben"), await signUp(url, "Cleo")];
    const elsewhere = await newHousehold(url, "Dov", "Eve");
    const { id: last } = (await createHome(ana)).body;
    // She has moved into a new home since, alone, and has started to fill it.
    const { id: now } = (await createHome(ana, { confirmDelete: true })).body;
    await ana.agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Unpack" }).expect(200);
    for (const home of [last, null]) {
      for (const [name, [method, path, body]] of Object.entries(answers(home, ben.id, elsewhere.household.inviteCode))) {
        const res = await ana.agent[method](path).send(body);
        if (home === null && (name === "delete" || name === "remove")) expect(res.status, name).toBe(400);
        else expect([res.status, res.body.message], `${name} ${home}`).toEqual([409, "Your household has changed since you opened this. Have a look and try again."]);
      }
    }
    expect((await current(ana)).id).toBe(now);
    expect((await ana.agent.get("/api/chores")).body).toHaveLength(1);

    // The same goes for someone who lived nowhere, and was removed or moved out in the meantime.
    expect((await cleo.agent.post("/api/households/leave").send({ home: now }).expect(409)).body.message).toMatch(/has changed/);
    // And leaving the home out does not get around it.
    for (const [method, path, body] of Object.values(answers(now, ben.id, elsewhere.household.inviteCode))) {
      await ana.agent[method](path).send({ ...body, home: undefined }).expect(400);
    }
    expect((await current(ana)).id).toBe(now);
  });

  it("only counts from someone who is still the admin, or still there to be removed", async () => {
    const { admin, member, household } = await newHousehold(url, "Ana", "Ben");
    const cleo = await signUp(url, "Cleo");
    await join(cleo, household.inviteCode);
    // Ana leaves on her laptop and comes back as a member. Her phone still shows the admin's buttons.
    await leave(admin);
    await join(admin, (await current(member)).inviteCode);
    const { remove, delete: wipe } = answers(household.id, cleo.id, "");
    for (const [method, path, body] of [remove, wipe]) {
      expect((await admin.agent[method](path).send(body).expect(409)).body.message).toMatch(/Only an admin/);
    }
    expect((await current(member)).members).toHaveLength(3);
    await leave(cleo);
    const [method, path, body] = remove;
    await member.agent[method](path).send(body).expect(409);
  });

  it("disconnects everyone who lived in a deleted home", async () => {
    const { admin, member, household } = await newHousehold(url, "Ana", "Ben");
    const lines = [admin, member].map(({ cookie }) => connect(port, { Cookie: cookie }));
    await Promise.all(lines.map(({ opened }) => opened));
    await admin.agent.delete("/api/households/current").send({ home: household.id }).expect(200);
    expect(await Promise.all(lines.map(({ closed }) => closed))).toEqual([4001, 4001]);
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
