import type { Server } from "http";
import request from "supertest";
import { db } from "../server/db";
import { householdMembers } from "../shared/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bill, connect, createHome, join, leave, moveIn, newHousehold, removeMember, signUp, startApp, type Person } from "./helpers";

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

      const refused = await go(member, { isLastOne: false }, 409);
      expect(refused.body.message).toMatch(/deletes the household and everything in it/);
      expect((await current(member)).id).toBe(id);

      await go(member, {});
      await join(late, inviteCode, {}, 404);
    }
  });

  it("tells the people who stay, straight away", async () => {
    const { admin, member } = await newHousehold(url, "Ana", "Ben");
    const ben = connect(port, { Cookie: member.cookie });
    await ben.opened;
    await leave(admin);
    await ben.caughtUp();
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

type Change = ["post" | "patch" | "delete", string, object];
const seeing = (person: Person, home: string | null, [method, path, body]: Change) => person.agent[method](path).set("X-Home", home ?? "none").send(body);
const CHANGED = "Your household has changed since you opened this. Have a look and try again.";

describe("saying yes to something that cannot be taken back", () => {
  /** Everything someone may have been asked on another device. */
  const answers = (someone: string, inviteCode: string, isLastOne = true): Record<string, Change> => ({
    leave: ["post", "/api/households/leave", { isLastOne }],
    join: ["post", "/api/households/join", { inviteCode, isLastOne }],
    create: ["post", "/api/households", { name: "New", timeZone: "UTC", isLastOne }],
    delete: ["delete", "/api/households/current", {}],
    remove: ["delete", `/api/households/members/${someone}`, {}],
    account: ["delete", "/api/user", { password: "correct-horse", isLastOne, debts: [] }],
  });

  it("counts only for the home it was given for", async () => {
    const [ana, ben, cleo] = [await signUp(url, "Ana"), await signUp(url, "Ben"), await signUp(url, "Cleo")];
    const elsewhere = await newHousehold(url, "Dov", "Eve");
    const { id: last } = (await createHome(ana)).body;
    // She has moved into a new home since, alone, and has started to fill it.
    const { id: now } = (await createHome(ana)).body;
    await ana.agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Unpack" }).expect(200);
    for (const home of [last, null]) {
      for (const [name, answer] of Object.entries(answers(ben.id, elsewhere.household.inviteCode))) {
        const res = await seeing(ana, home, answer);
        expect([res.status, res.body.message], `${name} ${home}`).toEqual([409, CHANGED]);
      }
    }
    expect((await current(ana)).id).toBe(now);
    expect((await ana.agent.get("/api/chores")).body).toHaveLength(1);

    // The same goes for someone who lived there, and was removed or moved out in the meantime.
    expect((await seeing(cleo, now, answers("", "").leave).expect(409)).body.message).toBe(CHANGED);
    // And leaving the home out, or making one up, does not get around it.
    for (const answer of Object.values(answers(ben.id, elsewhere.household.inviteCode))) {
      for (const home of ["", "null", "Maple Street"]) await seeing(ana, home, answer).expect(400);
    }
    expect((await current(ana)).id).toBe(now);
  });

  it("counts only when it is as they were told: the household goes with them, or it stays", async () => {
    const { admin, member } = await newHousehold(url, "Ana", "Ben");
    const elsewhere = await newHousehold(url, "Dov", "Eve");
    const { leave: _leave, delete: _delete, remove: _remove, ...others } = answers("", elsewhere.household.inviteCode);
    const all = (isLastOne: boolean) => Object.entries(answers("", elsewhere.household.inviteCode, isLastOne)).filter(([name]) => name === "leave" || name in others);
    const { id } = await current(member);
    // Ben was the last one when he read it. Since then Ana has joined.
    for (const [name, answer] of all(true)) expect((await seeing(member, id, answer).expect(409)).body.message, name).toMatch(/not the last one here any more/);
    await leave(admin);
    // And the other way round.
    for (const [name, answer] of all(false)) expect((await seeing(member, id, answer).expect(409)).body.message, name).toMatch(/You are the last one here/);
    for (const [, [method, path, body]] of all(true)) await seeing(member, id, [method, path, { ...body, isLastOne: undefined }]).expect(400);
    expect((await current(member)).id).toBe(id);
  });

  it("only counts from someone who is still the admin, or still there to be removed", async () => {
    const { admin, member, household } = await newHousehold(url, "Ana", "Ben");
    const cleo = await signUp(url, "Cleo");
    await join(cleo, household.inviteCode);
    // Ana leaves on her laptop and comes back as a member. Her phone still shows the admin's buttons.
    await leave(admin);
    await join(admin, (await current(member)).inviteCode);
    const { remove, delete: wipe } = answers(cleo.id, "");
    for (const answer of [remove, wipe]) {
      expect((await seeing(admin, household.id, answer).expect(409)).body.message).toMatch(/Only an admin/);
    }
    expect((await current(member)).members).toHaveLength(3);
    await leave(cleo);
    await seeing(member, household.id, remove).expect(409);
  });

  it("disconnects everyone who lived in a deleted home", async () => {
    const { admin, member } = await newHousehold(url, "Ana", "Ben");
    const lines = [admin, member].map(({ cookie }) => connect(port, { Cookie: cookie }));
    await Promise.all(lines.map(({ opened }) => opened));
    await admin.agent.delete("/api/households/current").expect(200);
    expect(await Promise.all(lines.map(({ closed }) => closed))).toEqual([4001, 4001]);
  });
});

describe("something typed for one home", () => {
  it("is never saved in another one, and nothing in another one is changed by it", async () => {
    const { admin: ana, member: ben, household: oak } = await newHousehold(url, "Ana", "Ben");
    const elm = await newHousehold(url, "Cleo", "Dov");
    await join(ben, elm.household.inviteCode);
    // What is in his new home, where he may change all of it.
    const chore = (await ben.agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Plants" }).expect(200)).body;
    const event = (await ben.agent.post("/api/calendar").send({ id: crypto.randomUUID(), title: "Dinner", startDate: "2027-01-05" }).expect(200)).body;
    const { expense } = bill(ben.id, { [ben.id]: 5, [elm.admin.id]: 5 }, { repeats: "monthly" });
    await ben.agent.post("/api/expenses").send({ expense, splits: [{ userId: ben.id, amount: 5 }, { userId: elm.admin.id, amount: 5 }] }).expect(200);
    const read = async () => (await Promise.all(["chores", "calendar", "expenses", "messages", "households/current"].map((path) => ben.agent.get(`/api/${path}`)))).map(({ body }) => body);
    const before = await read();
    const [{ splits }] = before[2];

    const changes: Change[] = [
      ["post", "/api/chores", { id: crypto.randomUUID(), title: "Bins" }],
      ["patch", `/api/chores/${chore.id}`, { status: "done" }],
      ["delete", `/api/chores/${chore.id}`, { repeats: false }],
      ["post", "/api/expenses", bill(ben.id, { [ben.id]: 5 })],
      ["patch", `/api/expenses/${expense.id}`, { repeats: null }],
      ["delete", `/api/expenses/${expense.id}`, { repeats: true, owed: 500 }],
      ["patch", `/api/expense-splits/${splits[0].id}`, { settled: true }],
      ["post", "/api/calendar", { id: crypto.randomUUID(), title: "Party", startDate: "2027-01-06" }],
      ["delete", `/api/calendar-events/${event.id}`, {}],
      ["post", "/api/messages", { content: "Meet outside Oak" }],
      ["patch", "/api/households/current", { name: "Oak Street" }],
      ["patch", "/api/households/current/time-zone", { timeZone: "Europe/London" }],
    ];
    // His laptop wakes up, and still shows the last home, or none.
    for (const home of [oak.id, null]) {
      for (const change of changes) {
        const res = await seeing(ben, home, change);
        expect([res.status, res.body.message], `${change[0]} ${change[1]}`).toEqual([409, CHANGED]);
      }
    }
    for (const change of changes) await seeing(ben, "", change).expect(400);
    // Someone who lives nowhere any more hears the same.
    await leave(ana);
    for (const change of changes) await seeing(ana, oak.id, change).expect(409);
    expect(await read()).toEqual(before);
  });

  it("is not needed for reading, and every answer says which home it is about, so a page can tell", async () => {
    const { admin: ana, member: ben, household: oak } = await newHousehold(url, "Ana", "Ben");
    const reads = ["chores", "expenses", "balance", "calendar", "messages"];
    // Like a page that still shows Oak, and like one that does not say what it shows.
    const about = async (person: Person, path: string) => {
      const [old, silent] = [await person.agent.get(`/api/${path}`).set("X-Home", oak.id), await person.agent.get(`/api/${path}`)];
      expect([silent.status, silent.headers["x-home"]], path).toEqual([old.status, old.headers["x-home"]]);
      return [old.status, old.headers["x-home"]];
    };
    for (const path of reads) expect(await about(ana, path), path).toEqual([200, oak.id]);
    await removeMember(ana, ben);
    for (const path of reads) expect(await about(ben, path), path).toEqual([404, "none"]);
    const elm = (await createHome(ben)).body;
    for (const path of reads) expect(await about(ben, path), path).toEqual([200, elm.id]);
    // Where they live, who they are and what is owed in every home are about no home, so no page holds those answers up.
    for (const path of ["households/current", "user", "user/debts"]) expect(await about(ben, path), path).toEqual([200, undefined]);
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
    expect(await Promise.all(tabs.map((tab) => tab.closed))).toEqual([4001, 4001]);
    await admin.agent.post("/api/messages").send({ content: "Still private" }).expect(200);
    await otherDevice.caughtUp();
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
