import type { Server } from "http";
import request from "supertest";
import * as pushService from "../server/deliver";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../server/db";
import { storage } from "../server/storage";
import { tick } from "../server/timer";
import { momentAt, occurrences, wallTime } from "../shared/dates";
import { pushSubscriptions, reminders } from "../shared/schema";
import { addDevice, allSent, bill, connect, countFromHere, moveIn, newAddress, signUp, startApp, ZONE, type Person } from "./helpers";

const [LOS_ANGELES, LONDON, AUCKLAND] = ["America/Los_Angeles", "Europe/London", "Pacific/Auckland"];

let server: Server;
let url: string;
let port: number;
let ana: Person, ben: Person;
let home: { id: string };
const send = vi.spyOn(pushService, "deliver");
/** The titles of what was sent since the last time this was asked. */
const sent = () => {
  const titles = send.mock.calls.map(([, body]) => JSON.parse(body as string).title);
  send.mockClear();
  return titles.sort();
};
const at = (date: string, time = "12:00", zone = ZONE) => momentAt({ date, time }, zone);
const itIsNow = (moment: Date) => vi.useFakeTimers({ toFake: ["Date"], now: moment });

beforeAll(async () => {
  ({ server, url, port } = await startApp());
  itIsNow(at("2027-01-05"));
  [ana, ben] = await Promise.all(["Ana", "Ben"].map((name) => signUp(url, name)));
});
afterAll(() => server.close());
beforeEach(async () => {
  itIsNow(at("2027-01-05"));
  home = await moveIn(ana, ben);
  await addDevice(ben);
  send.mockReset().mockResolvedValue(201);
});
afterEach(async () => {
  await Promise.all([db.delete(reminders), db.delete(pushSubscriptions)]);
  vi.useRealTimers();
});

const change = (timeZone: unknown, person = ana, from = newAddress()) =>
  person.agent.patch("/api/households/current/time-zone").set("X-Forwarded-For", from).send({ timeZone });
const get = async (path: string): Promise<any> => (await ana.agent.get(`/api/${path}`).expect(200)).body;
const post = async (path: string, body: object) => {
  const saved = (await ana.agent.post(`/api/${path}`).send(path === "calendar" || path === "chores" ? { id: crypto.randomUUID(), ...body } : body).expect(200)).body;
  await countFromHere(send); // the news about the new thing itself
  return saved;
};
const addChore = (more: object = {}) => post("chores", { title: "Bins", assignedTo: ben.id, dueDate: at("2027-01-06", "18:00"), ...more });
const addEvent = (more: object = {}) => post("calendar", { title: "Dinner", startDate: at("2027-01-06", "19:00"), reminder: null, ...more });
/** What the clock at home shows. */
const shows = async (moment: string) => {
  const { date, time } = wallTime(moment, (await get("households/current")).timeZone);
  return `${date} ${time}`;
};
/** The one minute it should come, and not the one before. */
async function expectAt(moment: Date, titles: string[]) {
  await tick(() => new Date(moment.getTime() - 1));
  expect(sent(), `just before ${moment.toISOString()}`).toEqual([]);
  await tick(() => moment);
  expect(sent(), `at ${moment.toISOString()}`).toEqual(titles);
}

describe("changing the time zone at home", () => {
  it("is limited, because everything at home moves along", async () => {
    const [from, statuses]: [string, number[]] = [newAddress(), []];
    for (let i = 0; i < 11; i++) statuses.push((await change(i % 2 ? ZONE : LONDON, ana, from)).status);
    expect(statuses).toEqual([...Array(10).fill(200), 429]);
  });

  it("is for an admin who lives there", async () => {
    const cleo = await signUp(url, "Cleo");
    await request(url).patch("/api/households/current/time-zone").send({ timeZone: LONDON }).expect(401);
    await change(LONDON, cleo).expect(404);
    await change(LONDON, ben).expect(403);
    // Also in the very step that saves it, in case that has changed since they asked.
    await expect(storage.changeTimeZone(home.id, ben.id, LONDON)).rejects.toMatchObject({ status: 403 });
    await expect(storage.changeTimeZone(home.id, cleo.id, LONDON)).rejects.toMatchObject({ status: 409 });
    expect((await get("households/current")).timeZone).toBe(ZONE);

    await change(LONDON).expect(200);
    expect((await ben.agent.get("/api/households/current")).body.timeZone).toBe(LONDON);
  });

  it("takes only a zone that exists and that every browser knows", async () => {
    for (const zone of ["Mars/Olympus", "", "Toronto", "+05:00", "Etc/GMT+5", "EST5EDT", null, 5]) {
      expect((await change(zone).expect(400)).body.message, String(zone)).toBeTruthy();
    }
    expect((await get("households/current")).timeZone).toBe(ZONE);
    for (const zone of ["UTC", "Asia/Kolkata", "Asia/Calcutta", "America/Argentina/Buenos_Aires"]) await change(zone).expect(200);
  });

  it("keeps what every clock shows, whenever clocks change here and there", async () => {
    // Toronto changes on 14 March, London on 28 March. In between they are an hour closer.
    const days = ["2027-01-20", "2027-03-14", "2027-03-20", "2027-03-28", "2027-07-01", "2026-11-01"];
    for (const day of days) {
      await addEvent({ title: day, startDate: at(day, "19:00"), endDate: at(day, "21:30") });
      await addChore({ title: day, dueDate: at(day, "18:15") });
    }
    await addEvent({ title: "All day", startDate: at("2027-02-01", "00:00"), endDate: at("2027-02-02", "23:59"), allDay: true });
    await addChore({ title: "No time", dueDate: at("2027-02-01", "23:59"), allDay: true });
    const clocks = async () => ({
      events: await Promise.all((await get("calendar")).map(async (e: any) => [e.title, await shows(e.startDate), e.endDate && (await shows(e.endDate))])),
      chores: await Promise.all((await get("chores")).map(async (c: any) => [c.title, await shows(c.dueDate)])),
    });
    const before = await clocks();
    expect(before.events).toContainEqual(["2027-03-20", "2027-03-20 19:00", "2027-03-20 21:30"]);
    for (const zone of [LONDON, AUCKLAND, LOS_ANGELES]) {
      await change(zone).expect(200);
      expect(await clocks(), zone).toEqual(before);
    }
    const summer = (await get("calendar")).find((event: any) => event.title === "2027-07-01");
    expect(summer.startDate).toBe("2027-07-02T02:00:00.000Z"); // 7 PM in Los Angeles
  });

  it("leaves alone when things happened, so a finished chore can still be reopened", async () => {
    const { id } = await addChore({ repeats: "daily" });
    await ben.agent.patch(`/api/chores/${id}`).send({ status: "done" }).expect(200);
    await post("messages", { content: "Done" });
    await post("expenses", bill(ana.id, { [ben.id]: 5 }));
    const [{ splits }] = await get("expenses");
    await ana.agent.patch(`/api/expense-splits/${splits[0].id}`).send({ settled: true }).expect(200);
    const happened = async () => ({
      chores: (await get("chores")).map((chore: any) => [chore.createdAt, chore.updatedAt, chore.completedAt]).sort(),
      messages: await get("messages"),
      expenses: await get("expenses"),
    });
    const before = await happened();
    itIsNow(at("2027-01-05", "12:30"));
    await change(LONDON).expect(200);
    expect(await happened()).toEqual(before);

    // Nobody has touched the next one, so it goes again.
    await ben.agent.patch(`/api/chores/${id}`).send({ status: "todo" }).expect(200);
    expect((await get("chores")).map((chore: any) => chore.id)).toEqual([id]);
  });

  it("goes live for everyone at home, and for nobody when it fails", async () => {
    const line = connect(port, { Cookie: ben.cookie });
    expect(await line.opened).toBe(101);
    await change("Mars/Olympus").expect(400);
    await change(LONDON, ben).expect(403);
    await line.caughtUp();
    expect(line.received).not.toContainEqual({ type: "changed", what: "members" });
    await change(LONDON).expect(200);
    await line.caughtUp();
    expect(line.received).toContainEqual({ type: "changed", what: "members" });
    line.socket.close();
  });

  it("keeps the time someone typed just before it changed", async () => {
    await change(LOS_ANGELES).expect(200);
    // Their screen still showed Toronto when they saved these.
    const event = await addEvent({ endDate: at("2027-01-06", "21:00"), timeZone: ZONE });
    expect([await shows(event.startDate), await shows(event.endDate)]).toEqual(["2027-01-06 19:00", "2027-01-06 21:00"]);
    const chore = await addChore({ timeZone: ZONE });
    expect(await shows(chore.dueDate)).toBe("2027-01-06 18:00");
    const { body } = await ana.agent.patch(`/api/chores/${chore.id}`).send({ dueDate: at("2027-01-07", "08:00"), timeZone: ZONE }).expect(200);
    expect(await shows(body.dueDate)).toBe("2027-01-07 08:00");
    await ana.agent.post("/api/calendar").send({ id: crypto.randomUUID(), title: "Trip", startDate: at("2027-01-06"), timeZone: "Mars/Olympus" }).expect(400);
  });
});

describe("what repeats, after the time zone changed", () => {
  it("an event stays at its time when clocks change there", async () => {
    await addEvent({ startDate: at("2027-01-06", "19:00"), endDate: at("2027-01-06", "20:00"), repeats: "weekly", reminder: "15min" });
    await change(LONDON).expect(200);
    const [event] = await get("calendar");
    const times = occurrences<any>(event, "2027-03-22", 14, LONDON); // clocks go forward on the 28th
    expect(times.map(({ startDate, endDate }) => [wallTime(startDate, LONDON), wallTime(endDate!, LONDON).time])).toEqual([
      [{ date: "2027-03-24", time: "19:00" }, "20:00"],
      [{ date: "2027-03-31", time: "19:00" }, "20:00"],
    ]);
    for (const day of ["2027-01-06", "2027-01-13"]) await expectAt(at(day, "18:45", LONDON), ["Dinner"]);
  });

  it("a chore comes back at its time and remembers the 31st", async () => {
    const { id } = await addChore({ dueDate: at("2027-01-31", "23:30"), repeats: "monthly" });
    await change(AUCKLAND).expect(200);
    const due = async () => (await get("chores")).filter((chore: any) => chore.status !== "done").map((chore: any) => chore.dueDate);
    const finish = (chore: string) => ben.agent.patch(`/api/chores/${chore}`).send({ status: "done" }).expect(200);
    await finish(id);
    expect(await shows((await due())[0])).toBe("2027-02-28 23:30");
    await finish((await get("chores")).find((chore: any) => chore.status !== "done").id);
    expect(await shows((await due())[0])).toBe("2027-03-31 23:30");
  });

  it("a bill due that day is added once, whichever way the clocks go", async () => {
    const draft = bill(ana.id, { [ben.id]: 5 }, { date: "2027-01-05", repeats: "weekly" });
    await ana.agent.post("/api/expenses").send(draft).expect(200);
    const dates = async () => (await get("expenses")).map((one: any) => one.date).sort();
    // It is 9:30 in Toronto, and 6:30 in Los Angeles.
    const now = at("2027-01-12", "09:30");
    await change(LOS_ANGELES).expect(200);
    await tick(() => now);
    expect(await dates()).toEqual(["2027-01-05"]);
    await change(ZONE).expect(200);
    await tick(() => now);
    expect(await dates()).toEqual(["2027-01-05", "2027-01-12"]);
    // Now it is that morning all over again, further west.
    await change(LOS_ANGELES).expect(200);
    await tick(() => now);
    await tick(() => at("2027-01-12", "09:00", LOS_ANGELES));
    expect(await dates()).toEqual(["2027-01-05", "2027-01-12"]);
    // And the next one is already due in Auckland.
    await change(AUCKLAND).expect(200);
    await tick(() => at("2027-01-19", "09:00", AUCKLAND));
    expect(await dates()).toEqual(["2027-01-05", "2027-01-12", "2027-01-19"]);
  });
});

describe("reminders, after the time zone changed", () => {
  it("come at the new moment", async () => {
    await addChore({ reminder: "1hour" });
    await addEvent({ reminder: "15min" });
    await change(LOS_ANGELES).expect(200);
    await tick(() => at("2027-01-06", "18:59")); // when Toronto would have had both
    expect(sent()).toEqual([]);
    await expectAt(at("2027-01-06", "17:00", LOS_ANGELES), ["Bins"]);
    await expectAt(at("2027-01-06", "18:45", LOS_ANGELES), ["Dinner"]);
  });

  it("are dropped when that moment has passed there, even if it has not started yet", async () => {
    // A day before 6 PM on the 6th is 6 PM on the 5th. In Auckland it is the morning of the 6th already.
    await addChore({ title: "Tomorrow", reminder: "1day" });
    await addChore({ title: "In time", reminder: "15min" });
    await addEvent({ title: "Every day", startDate: at("2027-01-05", "19:00"), repeats: "daily", reminder: "1day" });
    await change(AUCKLAND).expect(200);
    await tick();
    expect(sent()).toEqual([]);
    await expectAt(at("2027-01-06", "17:45", AUCKLAND), ["In time"]);
    await expectAt(at("2027-01-06", "19:00", AUCKLAND), ["Every day"]); // for the 7th
  });

  it("still come on the other side of now", async () => {
    await addChore({ reminder: "1day" });
    await change(LONDON).expect(200);
    await expectAt(at("2027-01-05", "18:00", LONDON), ["Bins"]);
  });

  it("count from 9 in the morning there when there is only a day", async () => {
    await addChore({ dueDate: at("2027-01-07", "23:59"), allDay: true, reminder: "1hour" });
    await addEvent({ startDate: at("2027-01-07", "00:00"), endDate: at("2027-01-07", "23:59"), allDay: true, reminder: "15min" });
    await change(LOS_ANGELES).expect(200);
    await expectAt(at("2027-01-07", "08:00", LOS_ANGELES), ["Bins"]);
    await expectAt(at("2027-01-07", "08:45", LOS_ANGELES), ["Dinner"]);
  });

  it("do not come back for a chore that is done", async () => {
    const { id } = await addChore({ reminder: "1hour" });
    await ben.agent.patch(`/api/chores/${id}`).send({ status: "done" }).expect(200);
    await allSent();
    await change(LOS_ANGELES).expect(200);
    await ben.agent.patch(`/api/chores/${id}`).send({ dueDate: at("2027-01-08", "18:00", LOS_ANGELES) }).expect(200);
    expect(await db.select().from(reminders)).toEqual([]);
  });

  it("are not lost or doubled when one is just being sent", async () => {
    await addEvent({ startDate: at("2027-01-05", "13:30"), repeats: "daily", reminder: "1hour" });
    itIsNow(at("2027-01-05", "12:30"));
    const [{ id }] = await storage.dueReminders(new Date());
    const inHand = await storage.takeReminder(id, new Date());
    await change(LOS_ANGELES).expect(200);
    await storage.finishReminder(inHand!, { to: [], tryAgain: false }, new Date());
    await expectAt(at("2027-01-05", "12:30", LOS_ANGELES), ["Dinner"]);
    await expectAt(at("2027-01-06", "12:30", LOS_ANGELES), ["Dinner"]);
  });
});
