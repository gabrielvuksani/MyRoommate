import type { Server } from "http";
import request from "supertest";
import { getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "../server/db";
import { storage } from "../server/storage";
import * as schema from "../shared/schema";
import { addDays, dayOf } from "../shared/dates";
import { addDevice, bill, connect, debtsOf, deleteAccount, join, leave, moveIn, newHousehold, removeMember, signUp, startApp, ZONE, type Person } from "./helpers";

let server: Server;
let url: string;
let port: number;
let ana: Person, ben: Person, cleo: Person;
beforeAll(async () => void ({ server, url, port } = await startApp()));
afterAll(() => server.close());
beforeEach(async () => {
  [ana, ben, cleo] = await Promise.all(["Ana", "Ben", "Cleo"].map((name) => signUp(url, name)));
  const { inviteCode } = await moveIn(ana, ben);
  await join(cleo, inviteCode);
});

const get = async (person: Person, path: string) => (await person.agent.get(`/api/${path}`).expect(200)).body;
/** Everything in the database, as text, table by table. */
async function everything() {
  const tables = Object.values(schema).filter((table) => is(table, PgTable)) as PgTable[];
  return Object.fromEntries(await Promise.all(tables.map(async (table) => [getTableName(table), JSON.stringify(await db.select().from(table))])));
}

describe("deleting an account", () => {
  it("leaves nothing personal in any table", async () => {
    const photo = "https://photos.example/ben.jpg";
    await storage.updateUser(ben.id, { firstName: "Benedikt", lastName: "Okafor" });
    await storage.setProfilePhoto(ben.id, photo);
    await ben.agent.patch("/api/user").send({ profileColor: "from-lime-400" }).expect(200);
    await addDevice(ben);
    await storage.createPasswordReset(ben.email, `hash-for-${ben.id}`, new Date());
    await request(url).post("/api/login").send({ email: ben.email, password: "correct-horse" }).expect(200); // another device
    const listing = { title: "Room", rent: 700, location: "4 King Street", city: "Hamilton", availableFrom: "2027-02-01", roomType: "private", housingType: "house", contactInfo: ben.email };
    const { body: posted } = await ben.agent
      .post("/api/roommate-listings").field("listing", JSON.stringify(listing))
      .attach("photos", Buffer.from([0xff, 0xd8, 0xff, 0xe0]), "room.jpg").expect(200);
    await ben.agent.post("/api/messages").send({ content: "Hello" }).expect(200);
    const secrets = [ben.email, "Benedikt", "Okafor", photo, "from-lime-400", "4 King Street", `hash-for-${ben.id}`];
    const before = await everything();
    for (const secret of secrets) expect(JSON.stringify(before), secret).toContain(secret);

    await deleteAccount(ben);
    const after = await everything();
    // The photo itself still has to go, which the timer does. See tests/photos.test.ts.
    expect(JSON.parse(after.unused_photos).map(({ url }: any) => url)).toEqual([photo]);
    delete after.unused_photos;
    for (const [table, rows] of Object.entries(after)) for (const secret of secrets) expect(rows, `${table}: ${secret}`).not.toContain(secret);
    for (const table of ["sessions", "push_subscriptions", "password_resets", "household_members", "roommate_listings"]) expect(after[table], table).not.toContain(ben.id);
    expect(JSON.parse(after.listing_photos)).toEqual([]);
    await request(url).get(posted.images[0]).expect(404);
    const [row] = JSON.parse(after.users).filter(({ id }: any) => id === ben.id);
    expect(row).toMatchObject({ firstName: "Former member", lastName: null, email: null, password: null, profileColor: null });
  });

  it("keeps what was shared, under Former member and without an email", async () => {
    await ben.agent.post("/api/messages").send({ content: "Bins go out tonight" }).expect(200);
    await ben.agent.post("/api/calendar").send({ id: crypto.randomUUID(), title: "Dinner", startDate: "2027-01-05T18:00:00Z", attendees: [ben.id, ana.id] }).expect(200);
    await ben.agent.post("/api/expenses").send(bill(ben.id, { [ana.id]: "12.34", [ben.id]: 1 })).expect(200);
    const { body: chore } = await ben.agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Windows", assignedTo: ben.id }).expect(200);
    await ben.agent.patch(`/api/chores/${chore.id}`).send({ status: "done" }).expect(200);
    await ben.agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Mop", assignedTo: ben.id }).expect(200);
    await deleteAccount(ben);

    const former = expect.objectContaining({ firstName: "Former member", lastName: null, hasLeftApp: true, profileImageUrl: null });
    expect(await get(ana, "messages")).toEqual([expect.objectContaining({ content: "Bins go out tonight", user: former })]);
    expect(await get(ana, "calendar")).toEqual([expect.objectContaining({ title: "Dinner", creator: former })]);
    const [expense] = await get(ana, "expenses");
    expect(expense.paidByUser).toEqual(former);
    expect(expense.splits.find((split: any) => split.userId === ben.id).user).toEqual(former);
    expect(expense.splits.find((split: any) => split.userId === ana.id).user.hasLeftApp).toBe(false);
    const chores = Object.fromEntries((await get(ana, "chores")).map((one: any) => [one.title, one.assignedUser]));
    expect(chores).toEqual({ Windows: former, Mop: null });
    expect((await get(ana, "households/current")).members.map((member: any) => member.userId).sort()).toEqual([ana.id, cleo.id].sort());
    for (const path of ["messages", "calendar", "expenses", "chores", "households/current", "user/debts"]) {
      expect(JSON.stringify(await get(ana, path)), path).not.toContain(ben.email);
    }
  });

  it("does not change what the others owe, and shows the person what is open first", async () => {
    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ben.id]: "10.01", [cleo.id]: 5 })).expect(200);
    await ben.agent.post("/api/expenses").send(bill(ben.id, { [ana.id]: 3, [cleo.id]: "1200.50" })).expect(200);
    const debts = async (person: Person) => Object.fromEntries((await get(person, "user/debts")).map((debt: any) => [debt.user.firstName, [debt.owesYou, debt.youOwe]]));
    expect(await debts(ben)).toEqual({ Ana: [300, 1001], Cleo: [120050, 0] });
    expect(JSON.stringify(await get(ben, "user/debts"))).not.toMatch(/email|password/);

    const balances = [await get(ana, "balance"), await get(cleo, "balance")];
    // It is still theirs to see after moving out, although the bills are not.
    await leave(ben);
    expect(await debts(ben)).toEqual({ Ana: [300, 1001], Cleo: [120050, 0] });
    await deleteAccount(ben);
    expect([await get(ana, "balance"), await get(cleo, "balance")]).toEqual(balances);
    expect(await debts(ana)).toMatchObject({ "Former member": [1001, 300] });
  });

  it("only counts for the debts they were shown, and a bill that was due by then stays", async () => {
    const today = dayOf(new Date(), ZONE);
    const rent = bill(ana.id, { [ana.id]: 20, [ben.id]: 20 }, { title: "Rent", date: today, repeats: "weekly" });
    await ana.agent.post("/api/expenses").send(rent).expect(200);
    const read = await debtsOf(ben);
    expect(read).toEqual([{ userId: ana.id, owesYou: 0, youOwe: 2000 }]);
    // The next one comes due while he looks at the question, before the timer gets to it.
    await db.update(schema.expenses).set({ date: addDays(today, -9), repeatsFrom: addDays(today, -9), nextOn: addDays(today, -2) });
    const line = connect(port, { Cookie: ana.cookie });
    await line.opened;
    expect((await deleteAccount(ben, { debts: read }, 409)).body.message).toMatch(/still owed has changed/);
    expect((await get(ben, "user")).email).toBe(ben.email);
    expect((await get(ben, "households/current")).members).toHaveLength(3);
    expect((await get(ana, "expenses")).map((one: any) => [one.date, !!one.nextOn]).sort()).toEqual([[addDays(today, -9), false], [addDays(today, -2), true]]);
    await line.caughtUp();
    expect(line.received).toContainEqual({ type: "changed", what: "bills" });
    line.socket.close();

    // Each of these is not what is owed. The order does not matter.
    await cleo.agent.post("/api/expenses").send(bill(cleo.id, { [ben.id]: 1 })).expect(200);
    const now = await debtsOf(ben);
    expect(now).toHaveLength(2);
    const [first, second] = now;
    for (const wrong of [[], [first], [first, { ...second, youOwe: second.youOwe + 1 }], [first, { ...second, owesYou: 1 }], [first, { ...second, userId: "someone" }], [...now, second]]) {
      await deleteAccount(ben, { debts: wrong }, 409);
    }
    await deleteAccount(ben, { debts: undefined }, 400);
    await deleteAccount(ben, { debts: now.toReversed() });
    expect(await get(ana, "balance")).toEqual({ owedToYouCents: 4000, youOweCents: 0 });
  });

  it("looks at the debts of someone without a home too, and keeps the note that they were removed", async () => {
    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ben.id]: 5 })).expect(200);
    await removeMember(ana, ben);
    await deleteAccount(ben, { debts: [] }, 409);
    expect((await get(ben, "user")).wasKickedFromHousehold).toBe(true);
    await deleteAccount(ben);
  });

  it("needs the right password", async () => {
    expect((await deleteAccount(ben, { password: "wrong-password" }, 403)).body.message).toBe("That is not your password");
    await deleteAccount(ben, { password: undefined }, 400);
    await request(url).delete("/api/user").send({ password: "correct-horse" }).expect(401);
    expect((await get(ben, "user")).email).toBe(ben.email);
  });

  it("does not go on with a password that was changed while it was being checked", async () => {
    const { householdId: home } = (await storage.getUserHousehold(ben.id))!;
    await expect(storage.deleteAccount({ id: ben.id, password: "the one before" }, { home, isLastOne: false }, [])).rejects.toMatchObject({ status: 401 });
    expect((await get(ben, "user")).email).toBe(ben.email);
  });

  it("hands on the admin role, stops their bills, and ends their connections", async () => {
    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ben.id]: 5 }, { repeats: "monthly" })).expect(200);
    const [mine, theirs] = [connect(port, { Cookie: ana.cookie }), connect(port, { Cookie: ben.cookie })];
    await Promise.all([mine.opened, theirs.opened]);
    await deleteAccount(ana);
    expect(await mine.closed).toBe(4001);
    await theirs.caughtUp();
    expect(theirs.received).toContainEqual({ type: "changed", what: "members" });
    expect((await get(ben, "households/current")).members.find((member: any) => member.role === "admin").userId).toBe(ben.id);
    expect((await get(ben, "expenses"))[0].nextOn).toBeNull();
    theirs.socket.close();
  });

  it("asks the last person first, because the household goes too", async () => {
    const { admin, member } = await newHousehold(url, "Eve", "Finn");
    await admin.agent.post("/api/expenses").send(bill(admin.id, { [member.id]: 5 })).expect(200);
    await deleteAccount(admin);
    expect((await deleteAccount(member, { isLastOne: false }, 409)).body.message).toMatch(/deletes the household and everything in it/);
    expect((await get(member, "user")).email).toBe(member.email);
    await deleteAccount(member);
    expect(await db.select().from(schema.expenses)).not.toContainEqual(expect.objectContaining({ paidBy: admin.id }));
  });

  it("ends every way in, and the same email can start again as someone new", async () => {
    await deleteAccount(ben);
    await ben.agent.get("/api/user").expect(401);
    await request(url).get("/api/user").set("Cookie", ben.cookie).expect(401);
    expect(await connect(port, { Cookie: ben.cookie }).opened).toBe(401);
    await request(url).post("/api/login").send({ email: ben.email, password: "correct-horse" }).expect(401);
    const { body } = await request(url).post("/api/register").send({ email: ben.email, password: "correct-horse", firstName: "Ben", lastName: "Again" }).expect(201);
    expect(body.id).not.toBe(ben.id);
  });

  it("is not undone by something that was still on its way", async () => {
    await deleteAccount(ben);
    const listing = { title: "Room", rent: 1, location: "x", city: "y", availableFrom: new Date(), roomType: "private", housingType: "house", contactInfo: ben.email } as const;
    await expect(storage.createRoommateListing(ben.id, listing as any, [])).rejects.toThrow(/sign in again/);
    await expect(storage.savePushSubscription(ben.id, { endpoint: "https://push.example/late", keys: { p256dh: "k", auth: "a" }, kinds: [] })).rejects.toThrow(/sign in again/);
    await expect(storage.createHousehold({ name: "Late", timeZone: "UTC" }, ben.id, { home: null, isLastOne: false })).rejects.toThrow(/sign in again/);
    expect(await storage.updateUser(ben.id, { firstName: "Ben" })).toBeUndefined();
    expect(await storage.setProfilePhoto(ben.id, "https://photos.example/late.jpg")).toBeUndefined();
    expect(await storage.createPasswordReset(ben.email, "late", new Date())).toBeUndefined();
  });

  it("features the next newest listing when theirs was the featured one", async () => {
    const post = (person: Person, title: string) => person.agent.post("/api/roommate-listings").field("listing", JSON.stringify({ title, rent: 1, location: "x", city: "y", availableFrom: "2027-02-01", roomType: "private", housingType: "house", contactInfo: person.email })).expect(200);
    await post(ana, "Ana's");
    await post(ben, "Ben's");
    await deleteAccount(ben);
    const { body } = await request(url).get("/api/roommate-listings?featured=true").expect(200);
    expect(body.map(({ title }: any) => title)).toEqual(["Ana's"]);
  });
});
