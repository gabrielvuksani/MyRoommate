import type { Server } from "http";
import * as pushService from "../server/deliver";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../server/db";
import { storage } from "../server/storage";
import { tick } from "../server/timer";
import { momentAt, wallTime } from "../shared/dates";
import { pushSubscriptions } from "../shared/schema";
import { addDevice, allSent, bill, connect, countFromHere, createHome, debtsOf, deleteAccount, deleteBill, join, leave, moveIn, newHousehold, removeMember, signUp, startApp, ZONE, type Person } from "./helpers";

let server: Server;
let url: string;
let port: number;
let ana: Person;
let ben: Person;
let home: { inviteCode: string };
const send = vi.spyOn(pushService, "deliver").mockResolvedValue(201);
const pushes = () => send.mock.calls.map(([, body]) => JSON.parse(body));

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
  await countFromHere(send);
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
      await tick(() => at(date, "08:59"));
      expect((await bills()).map((one) => one.id), repeats).toEqual([id]);
      await tick(() => at(date, "09:00"));
      const [first, second] = await bills();
      expect(first).toMatchObject({ id, repeats: null, nextOn: null });
      expect(second).toMatchObject({ ...details, title: "Rent", date, repeats, paidBy: ana.id, createdBy: ana.id, splitType: "custom" });
      expect(shares(second)).toEqual({ [ana.id]: "10.01", [ben.id]: "20.00" });
      for (const one of [first, second]) await deleteBill(ana, one.id);
    }
  });

  it("remembers the 31st, and adds every bill it missed with its own date", async () => {
    await addBill({ [ben.id]: 5 });
    await tick(() => at("2027-05-02"));
    expect(await dates()).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect((await bills()).map(({ repeats, nextOn }) => [repeats, nextOn])).toEqual([[null, null], [null, null], [null, null], ["monthly", "2027-05-31"]]);
    await tick(() => at("2027-05-02"));
    expect(await dates()).toHaveLength(4);
  });

  it("catches up after a missed week, on both sides of a clock change", async () => {
    await addBill({ [ben.id]: 5 }, { date: "2027-03-07", repeats: "weekly" });
    await tick(() => new Date("2027-03-14T12:59:00Z")); // 8:59 there, now that clocks have gone forward
    expect(await dates()).toEqual(["2027-03-07"]);
    await tick(() => new Date("2027-03-14T13:00:00Z"));
    expect(await dates()).toEqual(["2027-03-07", "2027-03-14"]);
    await tick(() => at("2027-03-29"));
    expect(await dates()).toEqual(["2027-03-07", "2027-03-14", "2027-03-21", "2027-03-28"]);
  });

  it("goes by the day at home, not the server's", async () => {
    const { body } = await createHome(ana, { name: "Island", timeZone: "Pacific/Kiritimati" });
    expect(body.timeZone).toBe("Pacific/Kiritimati");
    await addBill({ [ana.id]: 5 }, { date: "2027-02-01", repeats: "weekly" });
    await tick(() => new Date("2027-02-07T18:59:00Z")); // 8:59 on the 8th there
    expect(await dates()).toEqual(["2027-02-01"]);
    await tick(() => new Date("2027-02-07T19:00:00Z"));
    expect(await dates()).toEqual(["2027-02-01", "2027-02-08"]);
  });

  it("splits evenly between whoever lives there on the day", async () => {
    await addBill({ [ana.id]: 50, [ben.id]: 50 }, evenly);
    const cleo = await signUp(url, "Cleo");
    await join(cleo, home.inviteCode);
    await tick(() => at("2027-02-28"));
    const three = shares((await bills())[1]);
    expect(Object.keys(three).sort()).toEqual([ana.id, ben.id, cleo.id].sort());
    expect(Object.values(three).sort()).toEqual(["33.33", "33.33", "33.34"]);

    await leave(ben);
    await tick(() => at("2027-03-31"));
    expect(shares((await bills())[2])).toEqual({ [ana.id]: "50.00", [cleo.id]: "50.00" });
  });

  it("starts unpaid each time, and tells everyone, live and by notification", async () => {
    await addBill({ [ana.id]: 600, [ben.id]: "600.50" });
    const [{ splits }] = await bills();
    await ana.agent.patch(`/api/expense-splits/${splits.find((split: any) => split.userId === ben.id).id}`).send({ settled: true }).expect(200);
    await Promise.all([addDevice(ana), addDevice(ben)]);
    const listener = connect(port, { Cookie: ben.cookie });
    await listener.opened;
    await countFromHere(send);

    await tick(() => at("2027-02-28"));
    await Promise.all([allSent(), listener.caughtUp()]);
    expect((await bills())[1].splits.map((split: any) => split.settled)).toEqual([false, false]);
    expect(listener.received).toContainEqual({ type: "changed", what: "bills" });
    expect(pushes()).toEqual(Array(2).fill(expect.objectContaining({ title: "New expense", body: "Rent: $1,200.50", url: "/expenses" })));

    // The same topic would replace the other one on a phone that is off.
    await addBill({ [ben.id]: 5 }, { title: "Power", date: "2027-02-28" });
    await countFromHere(send);
    await tick(() => at("2027-03-31"));
    await allSent();
    const topics = new Map(send.mock.calls.map(([, body, { topic }]) => [JSON.parse(body).body, topic!]));
    expect([...topics.keys()].sort()).toEqual(["Power: $5.00", "Rent: $1,200.50"]);
    expect(new Set(topics.values()).size).toBe(2);
    for (const topic of topics.values()) expect(topic).toMatch(/^[\w-]{1,32}$/);
    listener.socket.close();
  });

  it("stops as soon as the payer or someone with a set share moves out, and the others are told", async () => {
    const cleo = await signUp(url, "Cleo");
    await join(cleo, home.inviteCode);
    await addBill({ [ana.id]: 5, [ben.id]: 5 }, { title: "Shared" });
    await addBill({ [cleo.id]: 5 }, { title: "Paid by Ben", paidBy: ben.id });
    await addBill({ [ana.id]: 5, [cleo.id]: 5, [ben.id]: 0 }, { title: "Nothing to do with Ben" });
    await addBill({ [ana.id]: 5, [ben.id]: 5, [cleo.id]: 5 }, { title: "Even", ...evenly });
    await addDevice(ana);
    await countFromHere(send);

    await leave(ben);
    await allSent();
    expect(pushes()).toEqual([expect.objectContaining({ title: "2 bills stopped repeating", kind: "expense" })]);
    expect(pushes()[0].body).toMatch(/Shared/);
    expect(pushes()[0].body).toMatch(/Paid by Ben/);
    const nextOn = async () => Object.fromEntries((await bills()).map((one) => [one.title, one.nextOn]));
    expect(await nextOn()).toEqual({ Shared: null, "Paid by Ben": null, "Nothing to do with Ben": "2027-02-28", Even: "2027-02-28" });

    await tick(() => at("2027-02-28"));
    const added = (await bills()).filter(({ date }) => date === "2027-02-28");
    expect(added.map(({ title }) => title).sort()).toEqual(["Even", "Nothing to do with Ben"]);
    for (const one of added) expect(Object.keys(shares(one)).sort()).toEqual([ana.id, cleo.id].sort());
  });

  it("says that it has stopped already, and keeps the reason, when someone on it moved out first", async () => {
    const { id } = await addBill({ [ben.id]: 5 });
    await leave(ben);
    const { body } = await ana.agent.patch(`/api/expenses/${id}`).send({ repeats: null }).expect(409);
    expect(body.message).toMatch(/does not repeat any more/);
    expect((await bills())[0]).toMatchObject({ repeats: "monthly", nextOn: null }); // which the card shows as "Stopped repeating"
  });

  it("stops when asked to or when it is deleted, and only at home", async () => {
    const { id } = await addBill({ [ben.id]: 5 });
    const stop = (person: Person, bill = id) => person.agent.patch(`/api/expenses/${bill}`).send({ repeats: null });
    await stop((await newHousehold(url, "Dov", "Eve")).admin).expect(404);
    await ana.agent.patch(`/api/expenses/${id}`).send({ amount: "1.00" }).expect(400);
    expect((await stop(ben).expect(200)).body).toMatchObject({ repeats: null, nextOn: null });
    expect((await stop(ben).expect(409)).body.message).toMatch(/does not repeat any more/);

    const other = await addBill({ [ben.id]: 5 });
    await deleteBill(ana, other.id, { repeats: true });
    await tick(() => at("2027-06-01"));
    expect(await dates()).toEqual(["2027-01-31"]);
  });

  it("says so when a newer one has taken over from the one being deleted", async () => {
    const { id } = await addBill({ [ben.id]: 5 });
    // It was still the newest when they were asked, with "It also stops repeating".
    await tick(() => at("2027-02-28"));
    expect((await deleteBill(ben, id, { repeats: true }, 409)).body.message).toMatch(/does not repeat any more. If a newer one was just added, look there/);
    expect(await dates()).toEqual(["2027-01-31", "2027-02-28"]);
    // Old ones can go, and the series goes on without them.
    await deleteBill(ben, id, { repeats: false });
    await tick(() => at("2027-03-31"));
    expect(await dates()).toEqual(["2027-02-28", "2027-03-31"]);
    await deleteBill(ben, id, { repeats: undefined }, 400);
  });

  it("does not add bills for days that had passed when it was made", async () => {
    await addBill({ [ben.id]: 5 }, { date: "2026-10-15" });
    await tick(() => at("2027-01-31"));
    expect(await dates()).toEqual(["2026-10-15"]);
    expect((await bills())[0].nextOn).toBe("2027-02-15");
  });
});

describe("a bill that is due when people move", () => {
  // The server was off, or could not reach the database, when its day came.
  const due = { date: "2027-01-24", repeats: "weekly" };
  const overdue = async (shares: Record<string, number>, more: object = {}) => {
    itIsNow("2027-01-24");
    await addBill(shares, { ...due, ...more });
    itIsNow("2027-01-31", "10:00"); // an hour after it should have been there
  };
  const sharesOn = async (date: string, person = ana) => Object.values((await bills(person)).filter((one) => one.date === date)[0]?.splits.map((split: any) => split.userId) ?? []).sort();
  const [both, newcomer] = [() => [ana.id, ben.id].sort(), async () => signUp(url, "Cleo")];

  it("is for the people who lived there on the day, not for someone who has just joined", async () => {
    await overdue({ [ana.id]: 45, [ben.id]: 45 }, evenly);
    const cleo = await newcomer();
    const line = connect(port, { Cookie: ben.cookie });
    await line.opened;
    await join(cleo, home.inviteCode);
    expect(await sharesOn("2027-01-31")).toEqual(both());
    await line.caughtUp();
    expect(line.received).toContainEqual({ type: "changed", what: "bills" });
    line.socket.close();
    await tick(() => at("2027-02-07"));
    expect(await dates()).toEqual(["2027-01-24", "2027-01-31", "2027-02-07"]);
    expect(await sharesOn("2027-02-07")).toHaveLength(3);
  });

  it("is still charged to someone who leaves, is removed, moves or closes their account", async () => {
    const ways = {
      leave: (person: Person) => leave(person),
      removed: (person: Person) => removeMember(ana, person),
      moves: (person: Person) => createHome(person),
      // It was not there when they read what they owe, so they are asked once more.
      account: async (person: Person) => {
        await deleteAccount(person, {}, 409);
        await deleteAccount(person);
      },
    };
    for (const [name, go] of Object.entries(ways)) {
      itIsNow("2027-01-24");
      const cleo = await newcomer();
      home = await moveIn(ana, cleo);
      await overdue({ [cleo.id]: 90 }, { title: "Set" });
      await overdue({ [ana.id]: 45, [cleo.id]: 45 }, { title: "Even", ...evenly });
      await go(cleo);
      const all = await bills();
      const last = (title: string) => all.filter((one) => one.title === title).map(({ date, nextOn, splits }) => [date, nextOn, splits.length]);
      expect(last("Set"), name).toEqual([["2027-01-24", null, 1], ["2027-01-31", null, 1]]);
      expect(last("Even"), name).toEqual([["2027-01-24", null, 2], ["2027-01-31", "2027-02-07", 2]]);
    }
  });

  it("goes by the old clock when the time zone changes", async () => {
    itIsNow("2027-01-24");
    await addBill({ [ben.id]: 5 }, due);
    // Half past nine in Toronto, and half past six in Los Angeles.
    itIsNow("2027-01-31", "09:30");
    await ana.agent.patch("/api/households/current/time-zone").send({ timeZone: "America/Los_Angeles" }).expect(200);
    expect(await dates()).toEqual(["2027-01-24", "2027-01-31"]);
    await tick();
    expect(await dates()).toHaveLength(2);
  });

  it("keeps everyone where they are when it cannot be added", async () => {
    await overdue({ [ana.id]: 45, [ben.id]: 45 }, evenly);
    const cleo = await newcomer();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const changes: [Person, string, string, object][] = [
      [cleo, "post", "households/join", { isLastOne: false, inviteCode: home.inviteCode }],
      [ben, "post", "households/leave", { isLastOne: false }],
      [ben, "delete", "user", { isLastOne: false, password: "correct-horse", debts: await debtsOf(ben) }],
      [ana, "delete", `households/members/${ben.id}`, {}],
      [ana, "patch", "households/current/time-zone", { timeZone: "America/Los_Angeles" }],
    ];
    for (const [person, method, path, body] of changes) {
      const spy = vi.spyOn(storage, "dueBills").mockRejectedValueOnce(new Error("no database"));
      await (person.agent as any)[method](`/api/${path}`).send(body).expect(500);
      spy.mockRestore();
    }
    const { members, timeZone } = (await ana.agent.get("/api/households/current")).body;
    expect([members.map((member: any) => member.userId).sort(), timeZone]).toEqual([both(), ZONE]);
    expect(await dates()).toEqual(["2027-01-24"]);
    quiet.mockRestore();
  });
});

describe("several things at once", () => {
  it("each show their own notification, and a new one about the same thing replaces the one before", async () => {
    await addDevice(ben);
    const said = async (work: () => Promise<unknown>) => {
      await countFromHere(send);
      await work();
      await allSent();
      return send.mock.calls.map(([, body, { topic }]) => {
        const { title, body: text, tag } = JSON.parse(body);
        expect(tag, title).toBe(topic); // on the phone, and on its way there
        expect(tag, title).toMatch(/^[\w-]{1,32}$/); // what push services take
        return [`${title}: ${text}`, tag] as const;
      });
    };
    const post = (path: string, body: object) => ana.agent.post(`/api/${path}`).send({ id: crypto.randomUUID(), ...body }).expect(200);
    const three = async (work: (title: string) => Promise<unknown>) => {
      const all = await said(async () => { for (const title of ["Bins", "Bathroom", "Plants"]) await work(title); });
      expect(all).toHaveLength(3);
      expect(new Set(all.map(([, tag]) => tag)).size, all[0][0]).toBe(3);
      return all;
    };
    const ids: string[] = [];
    const given = await three(async (title) => ids.push((await post("chores", { title, assignedTo: ben.id })).body.id));
    const finish = (status: string, id: string) => ana.agent.patch(`/api/chores/${id}`).send({ status }).expect(200);
    const done = await three(async () => finish("done", ids.shift()!));
    expect(given.map(([, tag]) => tag)).not.toEqual(done.map(([, tag]) => tag));
    await three((title) => post("calendar", { title, startDate: "2027-02-03" }));
    // Two people who move out one after the other stop different bills.
    const [cleo, dov] = [await signUp(url, "Cleo"), await signUp(url, "Dov")];
    for (const person of [cleo, dov]) {
      await join(person, (await ana.agent.get("/api/households/current")).body.inviteCode);
      await addBill({ [person.id]: 5 }, { title: `With ${person.id}` });
    }
    const stopped = await said(async () => { await leave(cleo); await leave(dov); });
    expect(new Set(stopped.map(([, tag]) => tag)).size).toBe(2);
    // The chat is one thing.
    const chat = await said(async () => { for (const content of ["Hi", "Anyone home?"]) await ana.agent.post("/api/messages").send({ content }).expect(200); });
    expect([chat.length, new Set(chat.map(([, tag]) => tag)).size]).toEqual([2, 1]);
  });
});

describe("a chore that repeats", () => {
  const chores = async (): Promise<any[]> => (await ana.agent.get("/api/chores").expect(200)).body;
  const open = async () => (await chores()).filter(({ status }) => status !== "done");
  const change = async (id: string, updates: object) => (await ben.agent.patch(`/api/chores/${id}`).send(updates).expect(200)).body;
  const add = async (more: object = {}) => {
    const chore = { title: "Bins", assignedTo: ben.id, dueDate: at("2027-02-01", "18:00"), repeats: "weekly", notes: "Both of them", subtasks: ["Green"], priority: "high", reminder: "1hour" };
    return (await ana.agent.post("/api/chores").send({ id: crypto.randomUUID(), ...chore, ...more }).expect(200)).body;
  };
  const due = (chore: any) => Object.values(wallTime(chore.dueDate, ZONE)).join(" ");

  it("comes back once it is done, for the same person, at every pace", async () => {
    const next = { daily: "2027-02-02", weekly: "2027-02-08", biweekly: "2027-02-15", monthly: "2027-03-01" };
    for (const [repeats, date] of Object.entries(next)) {
      const first = await add({ repeats });
      await tick(() => at("2027-01-31"));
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

  it("credits whoever did it, and not the person it was for", async () => {
    const { id } = await add();
    const who = async (chore = id) => (await chores()).filter((one) => one.id === chore).map(({ assignedUser, completedByUser }) => [assignedUser.firstName, completedByUser?.firstName ?? null])[0];
    await ana.agent.patch(`/api/chores/${id}`).send({ status: "done" }).expect(200);
    expect(await who()).toEqual(["Ben", "Ana"]);
    expect(await who((await open())[0].id)).toEqual(["Ben", null]);
    // Marking it again does not hand the credit over. Reopening takes it back.
    await change(id, { status: "done" });
    expect(await who()).toEqual(["Ben", "Ana"]);
    await change(id, { status: "todo" });
    expect(await who()).toEqual(["Ben", null]);
    await change(id, { status: "done" });
    expect(await who()).toEqual(["Ben", "Ben"]);
    await leave(ben);
    expect(await who()).toEqual(["Ben", "Ben"]);
  });

  it("says once who finished it, also when two people do so from an old screen", async () => {
    const cleo = await signUp(url, "Cleo");
    await join(cleo, home.inviteCode);
    const { id } = await add({ repeats: null });
    for (const person of [ana, ben, cleo]) await addDevice(person, ["chore"]);
    const says = async (person: Person, status: string) => {
      await countFromHere(send);
      await person.agent.patch(`/api/chores/${id}`).send({ status }).expect(200);
      await allSent();
      return send.mock.calls.map(([{ endpoint }, body]) => [[ana, ben, cleo].find((one) => endpoint.includes(one.id))!.email[0], JSON.parse(body).body]).sort();
    };
    const byAna = [["b", "Ana finished Bins"], ["c", "Ana finished Bins"]];
    expect(await says(ana, "done")).toEqual(byAna);
    expect(await says(ben, "done")).toEqual([]);
    expect(await says(ben, "todo")).toEqual([]);
    expect(await says(ana, "done")).toEqual(byAna); // reopened, so this is news again
  });

  it("stays for anyone when it was made for anyone, and reminds everyone at home", async () => {
    const { id } = await add({ assignedTo: null });
    await change(id, { status: "done" });
    const [next] = await open();
    expect(next).toMatchObject({ assignedTo: null, assignedUser: null, repeats: "weekly" });
    await Promise.all([addDevice(ana), addDevice(ben)]);
    await countFromHere(send);
    await tick(() => at("2027-02-08", "17:00"));
    expect(send.mock.calls.map(([{ endpoint }]) => endpoint.split("/")[3]).sort()).toEqual([ana.id, ben.id].sort());
  });

  it("says so when a newer one has taken over from the one being stopped or deleted", async () => {
    const { id } = await add();
    await change(id, { status: "done" });
    for (const request of [ana.agent.patch(`/api/chores/${id}`).send({ repeats: null }), ana.agent.delete(`/api/chores/${id}`).send({ repeats: true })]) {
      expect((await request.expect(409)).body.message).toMatch(/does not repeat any more. If a newer one was just added, look there/);
    }
    expect(await open()).toEqual([expect.objectContaining({ repeats: "weekly" })]);
    // Reopened in the meantime, so deleting it would end the series, which the question did not say.
    await change(id, { status: "todo" });
    expect((await ana.agent.delete(`/api/chores/${id}`).send({ repeats: false }).expect(409)).body.message).toMatch(/repeats again/);
    await change(id, { status: "done" });
    await ana.agent.delete(`/api/chores/${id}`).send({ repeats: false }).expect(200);
    expect(await chores()).toEqual([expect.objectContaining({ repeats: "weekly", status: "todo" })]);
  });

  it("needs a due date", async () => {
    for (const wrong of [{ repeats: "weekly" }, { reminder: "1day" }]) {
      const { body } = await ana.agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Mop", ...wrong }).expect(400);
      expect(body.message).toBe("Choose a due date first");
    }
    await ana.agent.patch(`/api/chores/${(await add()).id}`).send({ dueDate: null }).expect(400);
  });

  it("goes to anyone when its person moves out, and what they finished keeps their name", async () => {
    const [done, left] = [await add({ title: "Done", repeats: null }), await add({ title: "Left" })];
    await change(done.id, { status: "done" });
    await leave(ben);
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
    const event = { id: crypto.randomUUID(), title: "Yoga", startDate: at("2027-02-01", "19:00"), endDate: at("2027-02-01", "20:00"), repeats: "daily" };
    await ana.agent.post("/api/calendar").send(event).expect(200);
    await tick(() => at("2027-02-20"));
    expect((await ana.agent.get("/api/calendar")).body).toHaveLength(1);
    const { body } = await ana.agent.post("/api/calendar").send({ ...event, id: crypto.randomUUID(), endDate: at("2027-02-02", "19:01") }).expect(400);
    expect(body.message).toBe("It is still going on when it starts again");
  });
});
