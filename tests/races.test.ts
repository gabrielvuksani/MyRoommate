import type { Server } from "http";
import { eq, isNull } from "drizzle-orm";
import webpush from "web-push";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../server/db";
import { tick } from "../server/timer";
import { addDays, dayOf, momentAt, wallTime } from "../shared/dates";
import { calendarEvents, chores, expenses, householdMembers, households, pushSubscriptions, reminders, users } from "../shared/schema";
import { addDevice, bill, moveIn, settle, signUp, startApp, ZONE, type Person } from "./helpers";

// Two things at the same moment need two database connections. See tests/setup.ts.
describe.skipIf(!process.env.TEST_DATABASE_URL)("at the same moment", () => {
  let server: Server;
  let url: string;
  let ana: Person, ben: Person, cleo: Person, dov: Person, late: Person;
  beforeAll(async () => {
    ({ server, url } = await startApp());
    [ana, ben, cleo, dov, late] = await Promise.all(["Ana", "Ben", "Cleo", "Dov", "Late"].map((name) => signUp(url, name)));
  });
  afterAll(() => server?.close());

  it("saving one bill many times makes one bill", async () => {
    await moveIn(ana, ben);
    const draft = bill(ana.id, { [ana.id]: 30, [ben.id]: 30 }, { splitType: "equal" });
    const saves = await Promise.all(Array.from({ length: 8 }, () => ana.agent.post("/api/expenses").send(draft)));
    expect(saves.map((res) => res.status)).toEqual(Array(8).fill(200));
    expect(new Set(saves.map((res) => res.body.id)).size).toBe(1);
    const { body } = await ana.agent.get("/api/expenses");
    expect(body).toHaveLength(1);
    expect(body[0].splits).toHaveLength(2);
  });

  it("an even split waits for someone who is just joining", async () => {
    const household = await moveIn(ana, ben);
    const draft = bill(ana.id, { [ana.id]: 30, [ben.id]: 30 }, { splitType: "equal" });
    const saving = await db.transaction(async (tx) => {
      await tx.select().from(households).where(eq(households.id, household.id)).for("update");
      await tx.insert(householdMembers).values({ householdId: household.id, userId: late.id });
      const request = ana.agent.post("/api/expenses").send(draft).then((res) => res.status);
      await settle(300);
      return { request };
    });
    expect(await saving.request).toBe(409);
  });

  it("someone joining two homes at once ends up in one of them", async () => {
    for (let round = 0; round < 5; round++) {
      const [first, second] = [await moveIn(ana, ben), await moveIn(cleo, dov)];
      const codes = [first.inviteCode, second.inviteCode, first.inviteCode];
      await Promise.all([
        ...codes.map((inviteCode) => late.agent.post("/api/households/join").send({ inviteCode, confirmDelete: true })),
        late.agent.post("/api/households").send({ name: "Own place", timeZone: "America/Toronto", confirmDelete: true }),
      ]);
      const memberships = await db.select().from(householdMembers).where(eq(householdMembers.userId, late.id));
      expect(memberships).toHaveLength(1);
    }
    // Homes made and left again in the scramble are gone, not left behind empty.
    const empty = await db.select({ id: households.id }).from(households)
      .leftJoin(householdMembers, eq(householdMembers.householdId, households.id)).where(isNull(householdMembers.id));
    expect(empty).toEqual([]);
  });

  it("two people leaving at once cannot both think the other one stays", async () => {
    for (let round = 0; round < 5; round++) {
      const household = await moveIn(ana, ben);
      const leave = (person: Person) => person.agent.post("/api/households/leave").send({}).then((res) => res.status);
      expect((await Promise.all([leave(ana), leave(ben)])).sort()).toEqual([200, 409]);
      const left = await db.select().from(householdMembers).where(eq(householdMembers.householdId, household.id));
      expect(left.map((m) => m.role)).toEqual(["admin"]);
    }
  });

  it("two people swapping homes does not get stuck", async () => {
    for (let round = 0; round < 5; round++) {
      const [first, second] = [await moveIn(ana, ben), await moveIn(cleo, dov)];
      const swap = (person: Person, inviteCode: string) =>
        person.agent.post("/api/households/join").send({ inviteCode }).then((res) => res.status);
      const statuses = await Promise.all([
        swap(ana, second.inviteCode),
        swap(cleo, first.inviteCode),
      ]);
      // The second one may find that the code has just changed.
      for (const status of statuses) expect([200, 404]).toContain(status);
    }
  });

  const today = dayOf(new Date(), ZONE);
  const bills = async (person: Person): Promise<any[]> => (await person.agent.get("/api/expenses").expect(200)).body;
  /** A weekly bill whose last three dates, up to yesterday, were missed. */
  const overdueBill = async (more: object = {}) => {
    const draft = bill(ana.id, { [ana.id]: 30, [ben.id]: 30 }, { date: today, repeats: "weekly", ...more });
    const { id } = (await ana.agent.post("/api/expenses").send(draft).expect(200)).body;
    const [first, nextOn] = [addDays(today, -22), addDays(today, -15)];
    await db.update(expenses).set({ date: first, repeatsFrom: first, nextOn }).where(eq(expenses.id, id));
    return { id, dates: [first, nextOn, addDays(today, -8), addDays(today, -1)] };
  };

  it("many timers add each missed bill once", async () => {
    for (let round = 0; round < 5; round++) {
      await moveIn(ana, ben);
      const { dates } = await overdueBill({ splitType: "equal" });
      await Promise.all(Array.from({ length: 6 }, () => tick()));
      const all = await bills(ana);
      expect(all.map(({ date }) => date).sort()).toEqual(dates);
      expect(all.filter(({ nextOn }) => nextOn)).toHaveLength(1);
      for (const one of all) expect(one.splits).toHaveLength(2);
    }
  });

  it("many timers send each reminder once", async () => {
    const send = vi.spyOn(webpush, "sendNotification").mockResolvedValue({ statusCode: 201, body: "", headers: {} });
    await moveIn(ana, ben);
    await addDevice(ben);
    const soon = new Date(Date.now() + 30 * 60_000);
    for (let i = 0; i < 5; i++) {
      await ben.agent.post("/api/calendar").send({ title: `Event ${i}`, startDate: soon, reminder: "15min", attendees: [ben.id], repeats: i % 2 ? "daily" : null }).expect(200);
    }
    await settle(300);
    send.mockClear();
    const inTime = new Date(soon.getTime() - 10 * 60_000);
    await Promise.all(Array.from({ length: 6 }, () => tick(inTime)));
    expect(send.mock.calls.map(([, body]) => JSON.parse(body as string).title).sort()).toEqual([0, 1, 2, 3, 4].map((i) => `Event ${i}`));
    expect(await db.select().from(reminders)).toHaveLength(2);
    send.mockRestore();
  });

  it("the timer and someone moving out never bill the person who left", async () => {
    for (let round = 0; round < 8; round++) {
      const household = await moveIn(ana, ben);
      await overdueBill({ title: "Set" });
      await overdueBill({ title: "Even", splitType: "equal" });
      const leaving = round % 2 ? ben.agent.post("/api/households/leave").send({}) : ana.agent.delete(`/api/households/members/${ben.id}`);
      const [, left] = await Promise.all([tick(), leaving, tick()]);
      expect(left.status).toBe(200);
      const all = await bills(ana);
      // Whatever came first, a set share stops with Ben, and an even one goes on without.
      expect(all.filter(({ title, nextOn }) => title === "Set" && nextOn)).toEqual([]);
      const even = all.filter(({ title }) => title === "Even");
      expect(new Set(even.map(({ date }) => date)).size).toBe(even.length);
      expect(even.filter(({ nextOn }) => nextOn)).toHaveLength(1);
      expect(household.id).toBe(all[0].householdId);
    }
  });

  it("the timer and someone deleting or stopping the bill leave no half bills behind", async () => {
    for (let round = 0; round < 8; round++) {
      await moveIn(ana, ben);
      const { id, dates } = await overdueBill();
      const change = round % 2 ? ben.agent.delete(`/api/expenses/${id}`) : ben.agent.patch(`/api/expenses/${id}`).send({ repeats: null });
      const [, { status }] = await Promise.all([tick(), change, tick()]);
      const all = await bills(ana);
      for (const one of all) expect(one.splits).toHaveLength(2);
      if (round % 2) expect([[], dates.slice(1)]).toContainEqual(all.map(({ date }) => date).sort());
      else if (status === 200) expect(all).toHaveLength(1);
      else expect([status, all.map(({ date }) => date).sort()]).toEqual([409, dates]);
    }
  });

  it("a chore finished by two people at once comes back once", async () => {
    await moveIn(ana, ben);
    const { body } = await ana.agent.post("/api/chores").send({ title: "Bins", assignedTo: ben.id, dueDate: new Date(), repeats: "daily" }).expect(200);
    const finish = (person: Person) => person.agent.patch(`/api/chores/${body.id}`).send({ status: "done" }).then((res) => res.status);
    expect(await Promise.all([finish(ana), finish(ben), finish(ana), finish(ben)])).toEqual([200, 200, 200, 200]);
    expect((await ana.agent.get("/api/chores")).body).toHaveLength(2);
  });

  it("a chore finished while its person moves out comes back for anyone", async () => {
    for (let round = 0; round < 8; round++) {
      await moveIn(ana, ben);
      const { body } = await ana.agent.post("/api/chores").send({ title: "Bins", assignedTo: ben.id, dueDate: new Date(), repeats: "daily" }).expect(200);
      const [done, left] = await Promise.all([
        ana.agent.patch(`/api/chores/${body.id}`).send({ status: "done" }),
        ben.agent.post("/api/households/leave").send({}),
      ]);
      expect([done.status, left.status]).toEqual([200, 200]);
      const open = (await ana.agent.get("/api/chores")).body.filter((chore: any) => chore.status !== "done");
      expect(open).toEqual([expect.objectContaining({ assignedTo: null, repeats: "daily" })]);
    }
  });

  it("an account can be deleted while bills, messages and the timer are busy with it", async () => {
    for (let round = 0; round < 6; round++) {
      const gone = await signUp(url, "Gone");
      await moveIn(ana, gone);
      const shared = () => bill(ana.id, { [ana.id]: 5, [gone.id]: 5 });
      await ana.agent.post("/api/expenses").send(shared()).expect(200);
      const [removed, ...others] = await Promise.all([
        gone.agent.delete("/api/user").send({ password: "correct-horse" }),
        ...Array.from({ length: 4 }, () => ana.agent.post("/api/expenses").send(shared())),
        gone.agent.post("/api/messages").send({ content: "Bye" }),
        ...Array.from({ length: 4 }, () => addDevice(gone).then(() => ({ status: 200 }), () => ({ status: 401 }))),
        ana.agent.post("/api/calendar").send({ title: "Party", startDate: new Date(), attendees: [gone.id] }),
        tick().then(() => ({ status: 200 })),
      ]);
      expect(removed.status).toBe(200);
      // Each one is saved or refused with a reason. None gets stuck.
      for (const { status } of others) expect([200, 400, 401, 404]).toContain(status);
      expect(await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, gone.id))).toEqual([]);
      expect(JSON.stringify((await bills(ana)).concat((await ana.agent.get("/api/messages")).body))).not.toContain(gone.email);
    }
    await db.delete(calendarEvents);
  });

  it("a device that is being saved while its account is deleted goes too", async () => {
    const gone = await signUp(url, "Gone");
    const removing = await db.transaction(async (tx) => {
      await tx.select().from(users).where(eq(users.id, gone.id)).for("key share");
      await tx.insert(pushSubscriptions).values({ userId: gone.id, endpoint: `https://push.example/${gone.id}`, p256dhKey: "k", authKey: "a", kinds: [] });
      const request = gone.agent.delete("/api/user").send({ password: "correct-horse" }).then((res) => res.status);
      await settle(400);
      return { request };
    });
    expect(await removing.request).toBe(200);
    expect(await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, gone.id))).toEqual([]);
  });

  it("someone who is being removed cannot save anything any more", async () => {
    const household = await moveIn(ana, ben);
    const chore = (await ana.agent.post("/api/chores").send({ title: "Bins" }).expect(200)).body;
    const event = (await ana.agent.post("/api/calendar").send({ title: "Dinner", startDate: new Date() }).expect(200)).body;
    const [kept, repeating] = [bill(ana.id, { [ben.id]: 5 }), bill(ana.id, { [ana.id]: 5 }, { date: today, repeats: "weekly" })];
    for (const draft of [kept, repeating]) await ana.agent.post("/api/expenses").send(draft).expect(200);
    const [{ splits }] = (await bills(ana)).filter(({ id }) => id === kept.expense.id);
    const everything = async () => JSON.stringify(await Promise.all(["chores", "calendar", "expenses", "messages"].map(async (path) => (await ana.agent.get(`/api/${path}`)).body)));
    const before = await everything();

    const { agent } = ben;
    const saving = await db.transaction(async (tx) => {
      // The removal is on its way, and everything below was allowed a moment ago.
      await tx.select().from(households).where(eq(households.id, household.id)).for("update");
      await tx.delete(householdMembers).where(eq(householdMembers.userId, ben.id));
      const requests = [
        agent.post("/api/chores").send({ title: "Mop" }),
        agent.patch(`/api/chores/${chore.id}`).send({ status: "done" }),
        agent.delete(`/api/chores/${chore.id}`),
        agent.post("/api/expenses").send(bill(ana.id, { [ana.id]: 5 })),
        agent.patch(`/api/expenses/${repeating.expense.id}`).send({ repeats: null }),
        agent.delete(`/api/expenses/${kept.expense.id}`),
        agent.patch(`/api/expense-splits/${splits[0].id}`).send({ settled: true }),
        agent.post("/api/calendar").send({ title: "Party", startDate: new Date() }),
      ].map((request) => request.then((res) => res.status));
      await settle(400);
      return { requests };
    });
    expect(await Promise.all(saving.requests)).toEqual(Array(8).fill(404));

    // The rest, after moving back in. The pool has ten connections, and each request waits on one.
    await db.insert(householdMembers).values({ householdId: household.id, userId: ben.id });
    const others = await db.transaction(async (tx) => {
      await tx.select().from(households).where(eq(households.id, household.id)).for("update");
      await tx.delete(householdMembers).where(eq(householdMembers.userId, ben.id));
      const requests = [
        agent.post("/api/messages").send({ content: "Bye" }),
        agent.delete(`/api/calendar-events/${event.id}`),
        agent.patch("/api/households/current").send({ name: "Ben was here" }),
      ].map((request) => request.then((res) => res.status));
      await settle(400);
      return { requests };
    });
    expect(await Promise.all(others.requests)).toEqual([404, 404, 404]);
    expect(await everything()).toBe(before);
    expect((await ana.agent.get("/api/households/current")).body.name).toBe("Maple Street");
  });

  const VANCOUVER = "America/Vancouver";
  const changeZone = (timeZone: string) => ana.agent.patch("/api/households/current/time-zone").send({ timeZone }).then((res) => res.status);

  it("the time zone waits for what is being saved, and what comes after it waits too", async () => {
    const household = await moveIn(ana, ben);
    const seven = momentAt({ date: addDays(today, 3), time: "19:00" }, ZONE);
    let changed = false;
    const waiting = await db.transaction(async (tx) => {
      // Someone is halfway through saving a chore by the old clock.
      await tx.select().from(households).where(eq(households.id, household.id)).for("key share");
      await tx.insert(chores).values({ householdId: household.id, title: "Halfway", dueDate: seven, reminder: "1hour" });
      const change = changeZone(VANCOUVER).then((status) => ((changed = true), status));
      await settle(300);
      // And someone else saves an event, typed while the screen still showed the old one.
      const event = ben.agent.post("/api/calendar").send({ title: "After", startDate: seven, timeZone: ZONE, reminder: "1hour" }).then((res) => res.status);
      await settle(300);
      expect(changed).toBe(false);
      return { all: Promise.all([change, event]) };
    });
    expect(await waiting.all).toEqual([200, 200]);
    const [[chore], [event]] = [(await ana.agent.get("/api/chores")).body, (await ana.agent.get("/api/calendar")).body];
    for (const moment of [chore.dueDate, event.startDate]) expect(wallTime(moment, VANCOUVER)).toEqual({ date: addDays(today, 3), time: "19:00" });
    const saved = await db.select().from(reminders);
    expect(saved.map(({ sendAt }) => wallTime(sendAt, VANCOUVER).time)).toEqual(["18:00", "18:00"]);
    await db.delete(reminders);
  });

  it("the timer, the time zone and people saving at once keep one of everything", async () => {
    const send = vi.spyOn(webpush, "sendNotification").mockResolvedValue({ statusCode: 201, body: "", headers: {} });
    // Six in the evening at home, two days from now, so every reminder is still ahead when it starts.
    const [day, zones] = [addDays(today, 2), [VANCOUVER, "Europe/London", ZONE]];
    for (let round = 0; round < 9; round++) {
      await moveIn(ana, ben);
      await addDevice(ben);
      const { dates } = await overdueBill({ splitType: "equal" });
      const add = (title: string) => ben.agent.post("/api/calendar").send({
        title, startDate: momentAt({ date: day, time: "18:00" }, ZONE), endDate: momentAt({ date: day, time: "20:00" }, ZONE), timeZone: ZONE, reminder: "1hour", repeats: "daily",
      }).then((res) => res.status);
      for (const title of ["One", "Two", "Three"]) expect(await add(title)).toBe(200);
      await settle(50);
      send.mockClear();
      // The timer runs at the very minute the old clock says five.
      const five = momentAt({ date: day, time: "17:00" }, ZONE);
      const statuses = await Promise.all([changeZone(zones[round % 3]), tick(five), add("Four"), tick(), tick(five), changeZone(zones[(round + 1) % 3]), add("Five")]);
      expect(statuses.filter((status) => status !== undefined)).toEqual([200, 200, 200, 200]);

      const { timeZone } = (await ana.agent.get("/api/households/current")).body;
      const events = (await ana.agent.get("/api/calendar")).body;
      expect(events.map(({ title }: any) => title).sort()).toEqual(["Five", "Four", "One", "Three", "Two"]);
      for (const { startDate, endDate } of events) {
        expect([wallTime(startDate, timeZone), wallTime(endDate, timeZone)]).toEqual([{ date: day, time: "18:00" }, { date: day, time: "20:00" }]);
      }
      const left = await db.select().from(reminders);
      expect(left.map(({ eventId }) => eventId).sort()).toEqual(events.map(({ id }: any) => id).sort());
      for (const { startsAt, sendAt } of left) {
        expect([wallTime(sendAt, timeZone).time, wallTime(startsAt, timeZone).time]).toEqual(["17:00", "18:00"]);
      }
      // No bill twice and none left out. The timer that is two days ahead may have added nothing more.
      const all = (await bills(ana)).map(({ date }) => date).sort();
      expect(all).toEqual(dates);
      await Promise.all([db.delete(reminders), db.delete(pushSubscriptions)]);
    }
    send.mockRestore();
  });

  it("a join waits for a bill that is being saved", async () => {
    const household = await moveIn(ana, ben);
    let joined = false;
    const joining = await db.transaction(async (tx) => {
      const { expense } = bill(ana.id, { [ben.id]: 5 });
      await tx.insert(expenses).values({ ...expense, amount: "5.00", splitType: "custom", householdId: household.id, createdBy: ana.id });
      const request = late.agent.post("/api/households/join").send({ inviteCode: household.inviteCode, confirmDelete: true }).then((res) => {
        joined = true;
        return res.status;
      });
      await settle(300);
      expect(joined).toBe(false);
      return { request };
    });
    expect(await joining.request).toBe(200);
  });
});
