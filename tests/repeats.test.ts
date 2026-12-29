import type { Server } from "http";
import webpush from "web-push";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../server/db";
import { tick } from "../server/timer";
import { momentAt, wallTime } from "../shared/dates";
import { pushSubscriptions } from "../shared/schema";
import { addDevice, bill, connect, moveIn, newHousehold, settle, signUp, startApp, ZONE, type Person } from "./helpers";

let server: Server;
let url: string;
let port: number;
let ana: Person;
let ben: Person;
let home: { inviteCode: string };
const send = vi.spyOn(webpush, "sendNotification").mockResolvedValue({ statusCode: 201, body: "", headers: {} });
const pushes = () => send.mock.calls.map(([, body]) => JSON.parse(body as string));

const at = (date: string, time = "12:00") => momentAt({ date, time }, ZONE);
/** Only the date is made up. Everything else takes as long as it takes. */
const itIsNow = (date: string, time?: string) => vi.useFakeTimers({ toFake: ["Date"], now: at(date, time) });

beforeAll(async () => {
  ({ server, url, port } = await startApp());
  itIsNow("2027-01-31");
  [ana, ben] = await Promise.all([signUp(url, "Ana"), signUp(url, "Ben")]);
});
afterAll(() => server.close());
beforeEach(async () => {
  itIsNow("2027-01-31");
  home = await moveIn(ana, ben);
  send.mockClear();
});
afterEach(async () => {
  await db.delete(pushSubscriptions);
  vi.useRealTimers();
});

const bills = async (person = ana): Promise<any[]> => {
  const { body } = await person.agent.get("/api/expenses").expect(200);
  return body.sort((a: any, b: any) => a.date.localeCompare(b.date));
};
const dates = async () => (await bills()).map(({ date }) => date);
const addBill = async (shares: Record<string, number | string>, more: object = {}) => {
  const draft = bill(ana.id, shares, { title: "Rent", date: "2027-01-31", repeats: "monthly", ...more });
  return (await ana.agent.post("/api/expenses").send(draft).expect(200)).body;
};
const evenly = { splitType: "equal" };
const shares = (of: any) => Object.fromEntries(of.splits.map((split: any) => [split.userId, split.amount]));

describe("a bill that repeats", () => {
  it("comes back at every pace, with everything it had", async () => {
    const next = { weekly: "2027-02-07", monthly: "2027-02-28", quarterly: "2027-04-30", yearly: "2028-01-31" };
    const details = { category: "rent", notes: "To the landlord", amount: "30.01" };
    for (const [repeats, date] of Object.entries(next)) {
      const { id } = await addBill({ [ana.id]: "10.01", [ben.id]: 20 }, { repeats, ...details });
      await tick(at(date, "08:59"));
      expect((await bills()).map((one) => one.id), repeats).toEqual([id]);
      await tick(at(date, "09:00"));
      const [first, second] = await bills();
      expect(first).toMatchObject({ id, repeats: null, nextOn: null });
      expect(second).toMatchObject({ ...details, title: "Rent", date, repeats, paidBy: ana.id, createdBy: ana.id, splitType: "custom" });
      expect(shares(second)).toEqual({ [ana.id]: "10.01", [ben.id]: "20.00" });
      for (const one of [first, second]) await ana.agent.delete(`/api/expenses/${one.id}`).expect(200);
    }
  });

  it("remembers the 31st, and adds every bill it missed with its own date", async () => {
    await addBill({ [ben.id]: 5 });
    await tick(at("2027-05-02"));
    expect(await dates()).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect((await bills()).map(({ repeats, nextOn }) => [repeats, nextOn])).toEqual([[null, null], [null, null], [null, null], ["monthly", "2027-05-31"]]);
    await tick(at("2027-05-02"));
    expect(await dates()).toHaveLength(4);
  });

  it("catches up after a missed week, on both sides of a clock change", async () => {
    await addBill({ [ben.id]: 5 }, { date: "2027-03-07", repeats: "weekly" });
    await tick(new Date("2027-03-14T12:59:00Z")); // 8:59 there, now that clocks have gone forward
    expect(await dates()).toEqual(["2027-03-07"]);
    await tick(new Date("2027-03-14T13:00:00Z"));
    expect(await dates()).toEqual(["2027-03-07", "2027-03-14"]);
    await tick(at("2027-03-29"));
    expect(await dates()).toEqual(["2027-03-07", "2027-03-14", "2027-03-21", "2027-03-28"]);
  });

  it("goes by the day at home, not the server's", async () => {
    const { body } = await ana.agent.post("/api/households").send({ name: "Island", timeZone: "Pacific/Kiritimati" }).expect(200);
    expect(body.timeZone).toBe("Pacific/Kiritimati");
    await addBill({ [ana.id]: 5 }, { date: "2027-02-01", repeats: "weekly" });
    await tick(new Date("2027-02-07T18:59:00Z")); // 8:59 on the 8th there
    expect(await dates()).toEqual(["2027-02-01"]);
    await tick(new Date("2027-02-07T19:00:00Z"));
    expect(await dates()).toEqual(["2027-02-01", "2027-02-08"]);
  });

  it("splits evenly between whoever lives there on the day", async () => {
    await addBill({ [ana.id]: 50, [ben.id]: 50 }, evenly);
    const cleo = await signUp(url, "Cleo");
    await cleo.agent.post("/api/households/join").send({ inviteCode: home.inviteCode }).expect(200);
    await tick(at("2027-02-28"));
    const three = shares((await bills())[1]);
    expect(Object.keys(three).sort()).toEqual([ana.id, ben.id, cleo.id].sort());
    expect(Object.values(three).sort()).toEqual(["33.33", "33.33", "33.34"]);

    await ben.agent.post("/api/households/leave").send({}).expect(200);
    await tick(at("2027-03-31"));
    expect(shares((await bills())[2])).toEqual({ [ana.id]: "50.00", [cleo.id]: "50.00" });
  });

  it("starts unpaid each time, and tells everyone, live and by notification", async () => {
    await addBill({ [ana.id]: 600, [ben.id]: "600.50" });
    const [{ splits }] = await bills();
    await ana.agent.patch(`/api/expense-splits/${splits.find((split: any) => split.userId === ben.id).id}`).send({ settled: true }).expect(200);
    await Promise.all([addDevice(ana), addDevice(ben)]);
    const listener = connect(port, { Cookie: ben.cookie });
    await listener.opened;
    await settle();
    send.mockClear();

    await tick(at("2027-02-28"));
    await settle();
    expect((await bills())[1].splits.map((split: any) => split.settled)).toEqual([false, false]);
    expect(listener.received).toContainEqual({ type: "changed", what: "bills" });
    expect(pushes()).toEqual(Array(2).fill(expect.objectContaining({ title: "New expense", body: "Rent: $1,200.50", url: "/expenses" })));
    listener.socket.close();
  });

  it("stops as soon as the payer or someone with a set share moves out, and the others are told", async () => {
    const cleo = await signUp(url, "Cleo");
    await cleo.agent.post("/api/households/join").send({ inviteCode: home.inviteCode }).expect(200);
    await addBill({ [ana.id]: 5, [ben.id]: 5 }, { title: "Shared" });
    await addBill({ [cleo.id]: 5 }, { title: "Paid by Ben", paidBy: ben.id });
    await addBill({ [ana.id]: 5, [cleo.id]: 5, [ben.id]: 0 }, { title: "Nothing to do with Ben" });
    await addBill({ [ana.id]: 5, [ben.id]: 5, [cleo.id]: 5 }, { title: "Even", ...evenly });
    await addDevice(ana);
    send.mockClear();

    await ben.agent.post("/api/households/leave").send({}).expect(200);
    await settle();
    expect(pushes()).toEqual([expect.objectContaining({ title: "2 bills stopped repeating", kind: "expense" })]);
    expect(pushes()[0].body).toMatch(/Shared/);
    expect(pushes()[0].body).toMatch(/Paid by Ben/);
    const nextOn = async () => Object.fromEntries((await bills()).map((one) => [one.title, one.nextOn]));
    expect(await nextOn()).toEqual({ Shared: null, "Paid by Ben": null, "Nothing to do with Ben": "2027-02-28", Even: "2027-02-28" });

    await tick(at("2027-02-28"));
    const added = (await bills()).filter(({ date }) => date === "2027-02-28");
    expect(added.map(({ title }) => title).sort()).toEqual(["Even", "Nothing to do with Ben"]);
    for (const one of added) expect(Object.keys(shares(one)).sort()).toEqual([ana.id, cleo.id].sort());
  });

  it("stops when asked to or when it is deleted, and only at home", async () => {
    const { id } = await addBill({ [ben.id]: 5 });
    const stop = (person: Person, bill = id) => person.agent.patch(`/api/expenses/${bill}`).send({ repeats: null });
    await stop((await newHousehold(url, "Dov", "Eve")).admin).expect(404);
    await ana.agent.patch(`/api/expenses/${id}`).send({ amount: "1.00" }).expect(400);
    expect((await stop(ben).expect(200)).body).toMatchObject({ repeats: null, nextOn: null });
    expect((await stop(ben).expect(409)).body.message).toMatch(/does not repeat any more/);

    const other = await addBill({ [ben.id]: 5 });
    await ana.agent.delete(`/api/expenses/${other.id}`).expect(200);
    await tick(at("2027-06-01"));
    expect(await dates()).toEqual(["2027-01-31"]);
  });

  it("does not add bills for days that had passed when it was made", async () => {
    await addBill({ [ben.id]: 5 }, { date: "2026-10-15" });
    await tick(at("2027-01-31"));
    expect(await dates()).toEqual(["2026-10-15"]);
    expect((await bills())[0].nextOn).toBe("2027-02-15");
  });
});

describe("a chore that repeats", () => {
  const chores = async (): Promise<any[]> => (await ana.agent.get("/api/chores").expect(200)).body;
  const open = async () => (await chores()).filter(({ status }) => status !== "done");
  const change = async (id: string, updates: object) => (await ben.agent.patch(`/api/chores/${id}`).send(updates).expect(200)).body;
  const add = async (more: object = {}) => {
    const chore = { title: "Bins", assignedTo: ben.id, dueDate: at("2027-02-01", "18:00"), repeats: "weekly", notes: "Both of them", subtasks: ["Green"], priority: "high", reminder: "1hour" };
    return (await ana.agent.post("/api/chores").send({ ...chore, ...more }).expect(200)).body;
  };
  const due = (chore: any) => Object.values(wallTime(chore.dueDate, ZONE)).join(" ");

  it("comes back once it is done, for the same person, at every pace", async () => {
    const next = { daily: "2027-02-02", weekly: "2027-02-08", biweekly: "2027-02-15", monthly: "2027-03-01" };
    for (const [repeats, date] of Object.entries(next)) {
      const first = await add({ repeats });
      await tick(at("2027-01-31"));
      expect(await open()).toHaveLength(1);
      itIsNow("2027-02-01", "20:00");
      expect(await change(first.id, { status: "done" })).toMatchObject({ status: "done", repeats: null });
      const [second, ...more] = await open();
      expect(more).toEqual([]);
      expect(second).toMatchObject({ title: "Bins", assignedTo: ben.id, notes: "Both of them", subtasks: ["Green"], priority: "high", reminder: "1hour", status: "todo", repeats });
      expect(due(second)).toBe(`${date} 18:00`);
      await change(second.id, { repeats: null });
      await change(second.id, { status: "done" });
      expect(await open()).toEqual([]);
      itIsNow("2027-01-31");
    }
  });

  it("does not pile up, and comes next after today when it was done late", async () => {
    const { id } = await add();
    itIsNow("2027-02-04");
    await tick();
    expect(await chores()).toHaveLength(1);
    await change(id, { status: "done" });
    expect(due((await open())[0])).toBe("2027-02-08 18:00");
  });

  it("makes one next chore, however often it is marked as done", async () => {
    const { id } = await add();
    for (let i = 0; i < 3; i++) await change(id, { status: "done" });
    expect(await chores()).toHaveLength(2);
  });

  it("takes the next one back when it is reopened, unless someone has started on it", async () => {
    const { id } = await add();
    await change(id, { status: "done" });
    expect(await change(id, { status: "todo" })).toMatchObject({ status: "todo", repeats: "weekly", completedAt: null });
    expect(await chores()).toHaveLength(1);

    await change(id, { status: "done" });
    const [next] = await open();
    itIsNow("2027-01-31", "12:01");
    await change(next.id, { status: "doing" });
    await change(id, { status: "todo" });
    expect((await open()).map((chore) => [chore.id, chore.repeats]).sort()).toEqual([[id, null], [next.id, "weekly"]].sort());
    await change(id, { status: "done" });
    expect(await chores()).toHaveLength(2);
  });

  it("needs a due date", async () => {
    for (const wrong of [{ repeats: "weekly" }, { reminder: "1day" }]) {
      const { body } = await ana.agent.post("/api/chores").send({ title: "Mop", ...wrong }).expect(400);
      expect(body.message).toBe("Choose a due date first");
    }
    await ana.agent.patch(`/api/chores/${(await add()).id}`).send({ dueDate: null }).expect(400);
  });

  it("goes to anyone when its person moves out, and what they finished keeps their name", async () => {
    const [done, left] = [await add({ title: "Done", repeats: null }), await add({ title: "Left" })];
    await change(done.id, { status: "done" });
    await ben.agent.post("/api/households/leave").send({}).expect(200);
    const who = async () => Object.fromEntries((await chores()).map((chore) => [chore.title, chore.assignedUser?.firstName ?? null]));
    expect(await who()).toEqual({ Done: "Ben", Left: null });

    // It still comes back, and a finished one that is reopened does not go to someone who left.
    await ana.agent.patch(`/api/chores/${left.id}`).send({ status: "done" }).expect(200);
    expect(await open()).toEqual([expect.objectContaining({ title: "Left", assignedTo: null, repeats: "weekly" })]);
    await ana.agent.patch(`/api/chores/${done.id}`).send({ status: "todo" }).expect(200);
    expect(await who()).toMatchObject({ Done: null });
  });
});

describe("an event that repeats", () => {
  it("is stored once, and has to end before it starts again", async () => {
    const event = { title: "Yoga", startDate: at("2027-02-01", "19:00"), endDate: at("2027-02-01", "20:00"), repeats: "daily" };
    await ana.agent.post("/api/calendar").send(event).expect(200);
    await tick(at("2027-02-20"));
    expect((await ana.agent.get("/api/calendar")).body).toHaveLength(1);
    const { body } = await ana.agent.post("/api/calendar").send({ ...event, endDate: at("2027-02-02", "19:01") }).expect(400);
    expect(body.message).toBe("It is still going on when it starts again");
  });
});
