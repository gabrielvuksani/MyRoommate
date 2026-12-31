import type { Server } from "http";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../server/db";
import * as pushService from "../server/deliver";
import { withShares } from "../server/storage";
import { tick } from "../server/timer";
import { dayOf } from "../shared/dates";
import { expenses, reminders, usedDrafts } from "../shared/schema";
import { addDevice, allSent, bill, connect, createHome, deleteBill, join, leave, newHousehold, signUp, startApp, ZONE, type Person } from "./helpers";

let server: Server;
let url: string;
let port: number;
let ana: Person;
let ben: Person;
let home: { inviteCode: string };

beforeAll(async () => void ({ server, url, port } = await startApp()));
afterAll(() => server.close());
beforeEach(async () => {
  const made = await newHousehold(url, "Ana", "Ben");
  [ana, ben, home] = [made.admin, made.member, made.household];
});

const bills = async (person: Person) => (await person.agent.get("/api/expenses").expect(200)).body;
const balance = async (person: Person) => (await person.agent.get("/api/balance").expect(200)).body;

it("the shares find their bills without each bill going through all of them, or a home with many would hold everyone up", () => {
  let looks = 0;
  const shares = Array.from({ length: 2000 }, (_, i) => ({ get expenseId() { looks++; return `bill ${i % 1000}`; } }));
  const found = withShares(Array.from({ length: 1001 }, (_, i) => ({ id: `bill ${i}` })), shares);
  expect(found.map(({ splits }) => splits.length)).toEqual([...Array(1000).fill(2), 0]);
  expect(looks).toBeLessThanOrEqual(2 * shares.length);
});

describe("saving a bill", () => {
  it("keeps everything that was filled in", async () => {
    const details = { notes: "Meter reading 4471", category: "utilities", date: "2026-12-24", repeats: "monthly" };
    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ben.id]: "12.50" }, details)).expect(200);
    expect((await bills(ben))[0]).toMatchObject({ ...details, amount: "12.50" });
  });

  it("explains a wrong date or unknown field instead of failing", async () => {
    for (const wrong of [{ date: "" }, { date: "soon" }, { date: "0000-01-01" }, { description: "?" }]) {
      const { body } = await ana.agent.post("/api/expenses").send(bill(ana.id, { [ben.id]: 5 }, wrong)).expect(400);
      expect(body.message).not.toMatch(/went wrong/);
    }
    expect(await bills(ana)).toEqual([]);
  });

  it("makes one bill and one alert when saved twice", async () => {
    const send = vi.spyOn(pushService, "deliver").mockResolvedValue(201);
    await ben.agent
      .post("/api/push/subscribe")
      .send({ endpoint: "https://push.example/ben", keys: { p256dh: "key", auth: "auth" } })
      .expect(200);
    const listener = connect(port, { Cookie: ben.cookie });
    await listener.opened;
    await listener.caughtUp();
    listener.received.length = 0;

    const draft = bill(ana.id, { [ana.id]: 30, [ben.id]: 30 });
    const first = await ana.agent.post("/api/expenses").send(draft).expect(200);
    const again = await ana.agent.post("/api/expenses").send(draft).expect(200);
    await Promise.all([allSent(), listener.caughtUp()]);

    expect(again.body.id).toBe(first.body.id);
    expect(await bills(ana)).toHaveLength(1);
    expect(await balance(ana)).toEqual({ owedToYouCents: 3000, youOweCents: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(listener.received).toHaveLength(1);
    listener.socket.close();
    send.mockRestore();

    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ana.id]: 30, [ben.id]: 30 })).expect(200);
    expect(await bills(ana)).toHaveLength(2);
  });

  it("does not hand over a bill to someone who guesses its id", async () => {
    const draft = bill(ana.id, { [ben.id]: 5 }, { title: "Private" });
    await ana.agent.post("/api/expenses").send(draft).expect(200);
    const other = await newHousehold(url, "Cleo", "Dov");
    const theirs = bill(other.admin.id, { [other.member.id]: 5 }, { id: draft.expense.id });
    for (const res of [
      await other.admin.agent.post("/api/expenses").send(theirs).expect(409),
      await ben.agent.post("/api/expenses").send({ ...draft }).expect(409),
    ]) {
      expect(res.text).not.toContain("Private");
    }
  });

  it("splits evenly only between everyone who lives there now", async () => {
    const even = { splitType: "equal" };
    const draft = bill(ana.id, { [ana.id]: 30, [ben.id]: 30 }, even);
    const cleo = await signUp(url, "Cleo");
    await join(cleo, home.inviteCode);

    const { body } = await ana.agent.post("/api/expenses").send(draft).expect(409);
    expect(body.message).toBe("Someone joined or left. Check the shares and save again.");
    // Leaving the type out means an even split too.
    const { splitType: _, ...untyped } = draft.expense;
    await ana.agent.post("/api/expenses").send({ ...draft, expense: untyped }).expect(409);
    expect(await bills(ana)).toEqual([]);

    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ana.id]: 20, [ben.id]: 20, [cleo.id]: 20 }, even)).expect(200);
    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ana.id]: 30, [ben.id]: 30 })).expect(200);
    await ana.agent
      .post("/api/expenses")
      .send(bill(ana.id, { [ana.id]: 30, [ben.id]: 30 }, { splitType: "percentage" }))
      .expect(200);
  });

  it("still returns the first bill when someone joins before the repeat", async () => {
    const draft = bill(ana.id, { [ana.id]: 30, [ben.id]: 30 }, { splitType: "equal" });
    await ana.agent.post("/api/expenses").send(draft).expect(200);
    const cleo = await signUp(url, "Cleo");
    await join(cleo, home.inviteCode);
    await ana.agent.post("/api/expenses").send(draft).expect(200);
    expect(await bills(ana)).toHaveLength(1);
  });
});

describe("saving a draft again", () => {
  it("says what was saved, and changes nothing, when something is different now", async () => {
    const draft = bill(ana.id, { [ana.id]: 45, [ben.id]: 45 }, { title: "Groceries" });
    await ana.agent.post("/api/expenses").send(draft).expect(200);
    const corrected = { ...bill(ana.id, { [ana.id]: 65, [ben.id]: 65 }, { ...draft.expense, amount: 130, notes: "And the cake" }) };
    for (const changed of [corrected, { ...draft, expense: { ...draft.expense, notes: "Receipt on the fridge" } }]) {
      const { body } = await ana.agent.post("/api/expenses").send(changed).expect(409);
      expect(body.message).toBe("This was saved already, as “Groceries”, $90.00. Your changes were not. To make them, delete that one, go back and add a new one.");
    }
    expect(await bills(ben)).toEqual([expect.objectContaining({ amount: "90.00", notes: null })]);
    // The same draft is still the same, in whatever order the shares come.
    await ana.agent.post("/api/expenses").send({ ...draft, splits: draft.splits.toReversed() }).expect(200);
    // And once that one is gone, there is room for the corrected one, as a draft of its own.
    await deleteBill(ben, draft.expense.id);
    for (const used of [draft, corrected]) {
      expect((await ana.agent.post("/api/expenses").send(used).expect(409)).body.message).toMatch(/has been deleted since/);
    }
    await ana.agent.post("/api/expenses").send({ ...corrected, expense: { ...corrected.expense, id: crypto.randomUUID() } }).expect(200);
    expect(await bills(ben)).toEqual([expect.objectContaining({ amount: "130.00", notes: "And the cake" })]);
  });

  it("never starts a second series, even when the first of it is gone by then", async () => {
    // The answer gets lost, the timer adds the next one, and someone deletes the first as history.
    const today = dayOf(new Date(), ZONE);
    const rent = bill(ana.id, { [ana.id]: 5, [ben.id]: 5 }, { repeats: "weekly", date: today });
    await ana.agent.post("/api/expenses").send(rent).expect(200);
    await tick(() => new Date(Date.now() + 8 * 86_400_000));
    await deleteBill(ben, rent.expense.id);
    const bins = { id: crypto.randomUUID(), title: "Bins", dueDate: new Date(), repeats: "weekly" };
    await ana.agent.post("/api/chores").send(bins).expect(200);
    await ben.agent.patch(`/api/chores/${bins.id}`).send({ status: "done" }).expect(200);
    await ben.agent.delete(`/api/chores/${bins.id}`).send({ repeats: false }).expect(200);
    const yoga = { id: crypto.randomUUID(), title: "Yoga", startDate: new Date(), repeats: "weekly" };
    await ana.agent.post("/api/calendar").send(yoga).expect(200);
    await ben.agent.delete(`/api/calendar-events/${yoga.id}`).expect(200);

    const lists = async () => Promise.all(["expenses", "chores", "calendar"].map(async (path) => (await ana.agent.get(`/api/${path}`)).body));
    const before = await lists();
    expect(before.map((list) => list.length)).toEqual([1, 1, 0]);
    for (const [path, draft] of [["expenses", rent], ["chores", bins], ["calendar", yoga]] as const) {
      const { body } = await ana.agent.post(`/api/${path}`).send(draft).expect(409);
      expect(body.message, path).toBe("This was saved already, and has been deleted since. If you still need it, go back and add a new one.");
    }
    expect(await lists()).toEqual(before);
  });

  it("is not used up when it could not be saved, nor by the id of something that came by itself", async () => {
    const draft = { id: crypto.randomUUID(), title: "Bins", dueDate: new Date(), repeats: "daily" };
    await ana.agent.post("/api/chores").send({ ...draft, assignedTo: "someone" }).expect(400);
    expect(await db.select().from(usedDrafts).where(eq(usedDrafts.id, draft.id))).toEqual([]);
    await ana.agent.post("/api/chores").send(draft).expect(200);
    await ana.agent.patch(`/api/chores/${draft.id}`).send({ status: "done" }).expect(200);
    const [next] = (await ana.agent.get("/api/chores")).body.filter(({ status }: any) => status === "todo");
    await ana.agent.post("/api/chores").send({ id: next.id, title: "Mop" }).expect(409);
  });

  it("goes with the home", async () => {
    const mine = () => db.select().from(usedDrafts).where(eq(usedDrafts.userId, ana.id));
    await ana.agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Mop" }).expect(200);
    await leave(ben);
    expect(await mine()).toHaveLength(1);
    await createHome(ana);
    expect(await mine()).toEqual([]);
  });

  it("knows it again after it was paid, stopped, or repeated", async () => {
    const draft = bill(ana.id, { [ana.id]: 5, [ben.id]: 5 }, { repeats: "weekly", date: "2026-12-01" });
    await ana.agent.post("/api/expenses").send(draft).expect(200);
    await db.update(expenses).set({ nextOn: "2026-12-08" });
    await tick(() => new Date("2026-12-10T17:00:00Z"));
    const [{ splits }] = (await bills(ana)).filter(({ id }: any) => id === draft.expense.id);
    await ana.agent.patch(`/api/expense-splits/${splits[0].id}`).send({ settled: true }).expect(200);
    const again = await ana.agent.post("/api/expenses").send(draft).expect(200);
    expect(again.body).toMatchObject({ id: draft.expense.id, repeats: null });
    expect(await bills(ana)).toHaveLength(2);
    await ana.agent.post("/api/expenses").send({ ...draft, expense: { ...draft.expense, repeats: null } }).expect(409);
  });

  it("makes one chore and one event too, with one alert", async () => {
    const send = vi.spyOn(pushService, "deliver").mockResolvedValue(201);
    await addDevice(ben);
    const [id, other] = [crypto.randomUUID(), crypto.randomUUID()];
    const [chore, event] = [
      { id, title: "Bins", assignedTo: ben.id, dueDate: "2027-01-05T23:00:00Z", repeats: "weekly", reminder: "1hour", timeZone: "America/Toronto" },
      { id: other, title: "Dinner", startDate: "2027-01-06T00:00:00Z", repeats: "weekly", reminder: "1hour", attendees: [ana.id, ben.id], timeZone: "America/Toronto" },
    ];
    for (const [path, draft] of [["chores", chore], ["calendar", event]] as const) {
      const save = (changes: object = {}, person = ana) => person.agent.post(`/api/${path}`).send({ ...draft, ...changes });
      const first = await save().expect(200);
      expect((await save().expect(200)).body.id).toBe(first.body.id);
      const { body } = await save({ title: "Something else" }).expect(409);
      expect(body.message).toBe(`This was saved already, as “${draft.title}”. Your changes were not. To make them, delete that one, go back and add a new one.`);
      expect((await ana.agent.get(`/api/${path}`)).body).toHaveLength(1);
      // Nobody in another home finds out about it by its id.
      const stranger = await newHousehold(url, "Cleo", "Dov");
      const refused = await stranger.admin.agent.post(`/api/${path}`).send({ id: draft.id, title: "Guess", startDate: path === "calendar" ? "2027-01-06" : undefined }).expect(409);
      expect(refused.text).not.toContain(draft.title);
    }
    await allSent();
    expect(send).toHaveBeenCalledTimes(2);
    expect((await db.select().from(reminders)).length).toBe(2);
    await ana.agent.post("/api/calendar").send({ ...event, attendees: [ben.id, ana.id] }).expect(200); // ticked in another order

    // The clock at home changed in between, and the form with it. It still says 7 PM.
    await ana.agent.patch("/api/households/current/time-zone").send({ timeZone: "America/Los_Angeles" }).expect(200);
    await ana.agent.post("/api/calendar").send({ ...event, startDate: "2027-01-06T03:00:00Z", timeZone: "America/Los_Angeles" }).expect(200);
    // Once it is done, it is still the same draft.
    await ben.agent.patch(`/api/chores/${id}`).send({ status: "done" }).expect(200);
    await ana.agent.post("/api/chores").send(chore).expect(200);
    expect((await ana.agent.get("/api/chores")).body).toHaveLength(2);
    send.mockRestore();
  });
});

describe("an even split", () => {
  it("is worked out here, whatever the request says", async () => {
    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ana.id]: 1, [ben.id]: 89 }, { splitType: "equal" })).expect(200);
    expect((await bills(ana))[0].splits.map((split: any) => split.amount)).toEqual(["45.00", "45.00"]);
    // The cent that is left over goes to whoever has lived there longest, as the form shows it.
    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ben.id]: "0.01", [ana.id]: 0 }, { splitType: "equal" })).expect(200);
    const [odd] = (await bills(ana)).filter(({ amount }: any) => amount === "0.01");
    expect(Object.fromEntries(odd.splits.map((split: any) => [split.userId, split.amount]))).toEqual({ [ana.id]: "0.01", [ben.id]: "0.00" });
  });
});

describe("deleting a bill", () => {
  it("only counts for what they were told is still owed", async () => {
    const { expense, splits } = bill(ana.id, { [ana.id]: 20, [ben.id]: "20.50" });
    await ana.agent.post("/api/expenses").send({ expense, splits }).expect(200);
    const [{ splits: saved }] = await bills(ana);
    const his = saved.find((split: any) => split.userId === ben.id).id;
    const settle = (settled: boolean) => ben.agent.patch(`/api/expense-splits/${his}`).send({ settled }).expect(200);
    await settle(true); // while she reads that $20.50 is still owed
    expect((await deleteBill(ana, expense.id, { owed: 2050 }, 409)).body.message).toMatch(/still owed on this bill has changed/);
    await settle(false); // and the other way round
    await deleteBill(ana, expense.id, { owed: 0 }, 409);
    await deleteBill(ana, expense.id, { owed: undefined }, 400);
    expect(await bills(ana)).toHaveLength(1);
    await deleteBill(ana, expense.id, { owed: 2050 });
    expect(await bills(ana)).toEqual([]);
  });
});

describe("paying back", () => {
  it("can be undone, and the balance follows", async () => {
    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ana.id]: "5.01", [ben.id]: "5.00" })).expect(200);
    const share = (await bills(ana))[0].splits.find((split: any) => split.userId === ben.id);
    expect(await balance(ben)).toEqual({ owedToYouCents: 0, youOweCents: 500 });

    await ben.agent.patch(`/api/expense-splits/${share.id}`).send({ settled: true }).expect(200);
    expect(await balance(ben)).toEqual({ owedToYouCents: 0, youOweCents: 0 });
    expect(await balance(ana)).toEqual({ owedToYouCents: 0, youOweCents: 0 });

    await ana.agent.patch(`/api/expense-splits/${share.id}`).send({ settled: false }).expect(200);
    expect(await balance(ana)).toEqual({ owedToYouCents: 500, youOweCents: 0 });
    expect((await bills(ana))[0].splits.find((split: any) => split.id === share.id).settledAt).toBeNull();
  });

  it("is still owed after someone moves out, with their name", async () => {
    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ben.id]: "10.01" })).expect(200);
    await leave(ben);
    expect(await balance(ana)).toEqual({ owedToYouCents: 1001, youOweCents: 0 });
    expect((await bills(ana))[0].splits[0].user.firstName).toBe("Ben");
  });
});
