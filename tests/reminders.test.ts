import type { Server } from "http";
import * as pushService from "../server/deliver";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../server/db";
import { storage } from "../server/storage";
import { tick } from "../server/timer";
import { addDays, momentAt, wallTime } from "../shared/dates";
import { pushSubscriptions, reminders } from "../shared/schema";
import { addDevice, join, leave, moveIn, signUp, startApp, ZONE, type Person } from "./helpers";

let server: Server;
let url: string;
let ana: Person, ben: Person, cleo: Person;
const send = vi.spyOn(pushService, "deliver");
const names = () => ({ [ana.id]: "Ana", [ben.id]: "Ben", [cleo.id]: "Cleo" });
/** Who was reminded since the last time this was asked. */
const reminded = () => {
  const calls = send.mock.calls.map(([{ endpoint }]) => names()[endpoint.split("/")[3]]);
  send.mockClear();
  return calls.sort();
};
const at = (date: string, time = "12:00") => momentAt({ date, time }, ZONE);
const itIsNow = (date: string, time?: string) => vi.useFakeTimers({ toFake: ["Date"], now: at(date, time) });

beforeAll(async () => {
  ({ server, url } = await startApp());
  itIsNow("2027-01-04");
  [ana, ben, cleo] = await Promise.all(["Ana", "Ben", "Cleo"].map((name) => signUp(url, name)));
});
afterAll(() => server.close());
beforeEach(async () => {
  itIsNow("2027-01-04");
  const { inviteCode } = await moveIn(ana, ben);
  await join(cleo, inviteCode);
  await Promise.all([ana, ben, cleo].map((person) => addDevice(person)));
  send.mockReset().mockResolvedValue(201);
});
afterEach(async () => {
  await Promise.all([db.delete(reminders), db.delete(pushSubscriptions)]);
  vi.useRealTimers();
});

const post = async (path: string, body: object) => {
  const saved = (await ana.agent.post(path).send({ id: crypto.randomUUID(), ...body }).expect(200)).body;
  await new Promise((resolve) => setTimeout(resolve, 50)); // the news about the new thing itself
  send.mockClear();
  return saved;
};
const addChore = (more: object = {}) => post("/api/chores", { title: "Bins", assignedTo: ben.id, dueDate: at("2027-01-05", "18:00"), reminder: "1hour", ...more });
const addEvent = (more: object = {}) => post("/api/calendar", { title: "Dinner", startDate: at("2027-01-05", "19:00"), reminder: "15min", ...more });

/** The one minute it should come, and not the one before. */
async function expectAt(date: string, time: string, who: string[]) {
  const moment = at(date, time);
  await tick(() => new Date(moment.getTime() - 1));
  expect(reminded(), `just before ${date} ${time}`).toEqual([]);
  await tick(() => moment);
  expect(reminded(), `at ${date} ${time}`).toEqual(who);
}

describe("a reminder", () => {
  it("about a chore goes to the person it is for, or to everyone", async () => {
    await addChore();
    await expectAt("2027-01-05", "17:00", ["Ben"]);
    await addChore({ assignedTo: null });
    await expectAt("2027-01-05", "17:00", ["Ana", "Ben", "Cleo"]);
  });

  it("about an event goes to its guests, or to everyone, and to whoever made it", async () => {
    await addEvent({ attendees: [ana.id, cleo.id] });
    await expectAt("2027-01-05", "18:45", ["Ana", "Cleo"]);
    await addEvent({ attendees: [ben.id] }); // Ana makes it, and is not a guest
    await expectAt("2027-01-05", "18:45", ["Ana", "Ben"]);
    for (const attendees of [[], null]) {
      await addEvent({ attendees });
      await expectAt("2027-01-05", "18:45", ["Ana", "Ben", "Cleo"]);
    }
  });

  it("says when it is at home, and is no use after that", async () => {
    await addChore();
    await addEvent({ reminder: "2hours", allDay: false });
    itIsNow("2027-01-05", "17:00");
    await tick();
    const sent = send.mock.calls.map(([, body, options]) => ({ ...JSON.parse(body), ttl: options!.TTL, topic: options!.topic }));
    expect(sent).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: "Bins", body: "Due Tue, Jan 5, 6:00 PM, Toronto time", url: "/chores", ttl: 3600 }),
      expect.objectContaining({ title: "Dinner", body: "Tue, Jan 5, 7:00 PM, Toronto time", url: "/calendar", ttl: 7200 }),
    ]));
    // Push services take at most 32 of these characters, and the same topic would replace the other one.
    for (const { topic } of sent) expect(topic).toMatch(/^[\w-]{1,32}$/);
    expect(new Set(sent.map(({ topic }) => topic)).size).toBe(2);
  });

  it("counts from the time that was given, also when that is 11:59 PM", async () => {
    await addChore({ dueDate: at("2027-01-06", "23:59") });
    await expectAt("2027-01-06", "22:59", ["Ben"]);
  });

  it("counts from 9 in the morning when there is only a day", async () => {
    await addChore({ dueDate: at("2027-01-06", "23:59"), allDay: true });
    await expectAt("2027-01-06", "08:00", ["Ben"]);
    await addEvent({ allDay: true, startDate: at("2027-01-06", "00:00"), endDate: at("2027-01-07", "23:59"), reminder: "1day" });
    await tick(() => new Date(at("2027-01-05", "09:00").getTime() - 1));
    expect(reminded()).toEqual([]);
    await tick(() => at("2027-01-05", "09:00"));
    expect(JSON.parse(send.mock.calls[0][1]).body).toBe("Wed, Jan 6");
  });

  it("is sent once", async () => {
    await addChore();
    for (const time of ["17:00", "17:01", "17:30"]) await tick(() => at("2027-01-05", time));
    expect(reminded()).toEqual(["Ben"]);
  });

  it("is still sent late if the thing has not started, and dropped if it has", async () => {
    await addChore();
    await tick(() => at("2027-01-05", "17:59"));
    expect(reminded()).toEqual(["Ben"]);
    await addChore();
    await tick(() => at("2027-01-05", "18:00"));
    expect(reminded()).toEqual([]);
    expect(await db.select().from(reminders)).toEqual([]);
  });

  it("comes after all when the server stopped while sending it", async () => {
    await addChore();
    const [{ id }] = await storage.dueReminders(at("2027-01-05", "17:00"));
    await storage.takeReminder(id, at("2027-01-05", "17:00")); // and then nothing more
    await tick(() => at("2027-01-05", "17:04"));
    expect(reminded()).toEqual([]);
    await tick(() => at("2027-01-05", "17:05"));
    await tick(() => at("2027-01-05", "17:11"));
    expect(reminded()).toEqual(["Ben"]);
  });

  it("follows what each device wants to hear about", async () => {
    await db.delete(pushSubscriptions);
    await addDevice(ana, ["message", "expense"]);
    await addDevice(ben, ["chore"]);
    await addChore({ assignedTo: null });
    await addEvent();
    await tick(() => at("2027-01-05", "17:00"));
    expect(reminded()).toEqual(["Ben"]);
    await tick(() => at("2027-01-05", "18:45"));
    expect(reminded()).toEqual([]);
  });

  it("does not come once the chore is done, deleted or moved to another day", async () => {
    const [done, gone, moved] = [await addChore(), await addChore(), await addChore()];
    await ben.agent.patch(`/api/chores/${done.id}`).send({ status: "done" }).expect(200);
    await ben.agent.delete(`/api/chores/${gone.id}`).send({ repeats: false }).expect(200);
    await ben.agent.patch(`/api/chores/${moved.id}`).send({ dueDate: at("2027-01-08", "18:00") }).expect(200);
    send.mockClear();
    await tick(() => at("2027-01-05", "17:00"));
    expect(reminded()).toEqual([]);
    await ben.agent.patch(`/api/chores/${done.id}`).send({ status: "todo" }).expect(200);
    await expectAt("2027-01-05", "17:00", ["Ben"]);
    await expectAt("2027-01-08", "17:00", ["Ben"]);
  });

  it("does not go to someone who has moved out", async () => {
    await addChore();
    await addEvent({ attendees: [ana.id, ben.id] });
    await leave(ben);
    send.mockClear();
    await expectAt("2027-01-05", "17:00", ["Ana", "Cleo"]); // the chore is for anyone now
    await expectAt("2027-01-05", "18:45", ["Ana"]);
  });

  it("is not sent for something made after its moment had passed", async () => {
    await addEvent({ startDate: at("2027-01-04", "12:10") });
    await tick(() => at("2027-01-04", "12:01"));
    expect(reminded()).toEqual([]);
  });
});

describe("a reminder that did not get through", () => {
  // What the push service of each person says.
  const answers: Record<string, () => number | Promise<number>> = {};
  beforeEach(() => {
    for (const name of Object.keys(answers)) delete answers[name];
    send.mockImplementation(async ({ endpoint }) => answers[names()[endpoint.split("/")[3]]]?.() ?? 201);
  });
  /** The minutes on that evening when someone was reminded, and who. */
  const during = async (from: string, until: string, date = "2027-01-05") => {
    const sent: [string, string[]][] = [];
    for (let now = at(date, from); now <= at(date, until); now = new Date(now.getTime() + 60_000)) {
      await tick(() => now);
      const who = reminded();
      if (who.length > 0) sent.push([wallTime(now, ZONE).time, who]);
    }
    return sent;
  };

  it("is tried again, only where it did not arrive, and less often as time goes by", async () => {
    let down = true;
    answers.Ben = () => (down ? 503 : 201);
    answers.Cleo = () => (down ? Promise.reject(new Error("no answer")) : 201);
    await addChore({ assignedTo: null });
    const tries = await during("17:00", "17:20");
    expect(tries[0]).toEqual(["17:00", ["Ana", "Ben", "Cleo"]]);
    expect(tries.slice(1).every(([, who]) => who.join() === "Ben,Cleo")).toBe(true);
    expect(tries.map(([time]) => time)).toEqual(["17:00", "17:01", "17:02", "17:04", "17:08", "17:16"]);
    down = false;
    expect(await during("17:21", "18:05")).toEqual([[expect.any(String), ["Ben", "Cleo"]]]);
  });

  it("is never sent once the thing has started, and the next one goes to everyone again", async () => {
    answers.Ben = () => 503;
    await addEvent({ attendees: [ana.id, ben.id], repeats: "daily" });
    const tries = await during("18:45", "19:30");
    expect(tries.length).toBeGreaterThan(3);
    expect(tries.at(-1)![0] < "19:00").toBe(true);
    expect(await during("18:44", "18:45", "2027-01-06")).toEqual([["18:45", ["Ana", "Ben"]]]);
  });

  it("is still tried again when the first try came late", async () => {
    answers.Ben = () => 503;
    await addChore();
    expect((await during("17:50", "18:05")).length).toBeGreaterThan(2);
  });

  it("is not tried again on a device that is gone, or once everyone has it", async () => {
    answers.Ben = () => 410;
    await addChore({ assignedTo: null });
    expect(await during("17:00", "18:05")).toEqual([["17:00", ["Ana", "Ben", "Cleo"]]]);
    expect(await storage.getUserPushSubscriptions(ben.id)).toEqual([]);
  });

  it("is tried again when the devices could not be looked up", async () => {
    await addChore();
    vi.spyOn(storage, "getHouseholdPushSubscriptions").mockRejectedValueOnce(new Error("no database"));
    expect(await during("17:00", "18:05")).toEqual([["17:01", ["Ben"]]]);
  });

  it("does not go to someone who has moved out in the meantime", async () => {
    answers.Ben = () => 503;
    await addEvent({ attendees: [ana.id, ben.id] });
    await tick(() => at("2027-01-05", "18:45"));
    await leave(ben);
    send.mockClear();
    expect(await during("18:46", "19:05")).toEqual([]);
  });

  it("asks the clock again for each one, because the one before may have taken a while", async () => {
    let now = at("2027-01-05", "18:59");
    for (const title of ["One", "Two"]) await addEvent({ title, attendees: [ana.id] });
    send.mockImplementation(async () => ((now = at("2027-01-05", "19:00")), 201));
    await tick(() => now);
    expect(reminded()).toEqual(["Ana"]);
    expect(await db.select().from(reminders)).toEqual([]);
  });
});

describe("a reminder that repeats", () => {
  // Every day, with a week's notice, so the next one is always due before this one starts.
  const everyDay = { startDate: at("2027-01-12", "19:00"), repeats: "daily", reminder: "1week" };
  const told = () => send.mock.calls.map(([{ endpoint }, body, { topic }]) => [names()[endpoint.split("/")[3]], JSON.parse(body).body.slice(5, 11), topic]);

  it("shows each date by itself, and the same date once", async () => {
    let down = true;
    send.mockImplementation(async ({ endpoint }) => (down && endpoint.includes(ben.id) ? 503 : 201));
    await addEvent({ ...everyDay, attendees: [ana.id, ben.id] });
    await tick(() => at("2027-01-06", "19:30")); // Two of them are due by now.
    const first = told();
    expect(first.filter(([who]) => who === "Ana").map(([, date]) => date)).toEqual(["Jan 12", "Jan 13"]);
    const [twelfth, thirteenth] = first.filter(([who]) => who === "Ana").map(([, , topic]) => topic);
    expect(twelfth).not.toBe(thirteenth);
    for (const [, , topic] of first) expect(topic).toMatch(/^[\w-]{1,32}$/);
    down = false;
    send.mockClear();
    await tick(() => at("2027-01-06", "20:01"));
    expect(told()).toEqual([["Ben", "Jan 13", thirteenth]]); // tried again, as the same one
  });

  it("does not wait for a device that keeps failing when the next one is due", async () => {
    let now = at("2027-01-05", "19:00");
    send.mockImplementation(async ({ endpoint }) => (endpoint.includes(ben.id) ? 503 : 201));
    await addEvent({ ...everyDay, attendees: [ana.id, ben.id] });
    const [got, tries]: [string[], string[]] = [[], []];
    const MINUTE = 60_000;
    while (now < at("2027-01-09", "18:00")) {
      await tick(() => now);
      const { date, time } = wallTime(now, ZONE);
      for (const [who, day] of told()) (who === "Ana" ? got : tries).push(who === "Ana" ? `${date} ${time} ${day}` : day);
      send.mockClear();
      // On to the first minute in which there is something to do again.
      const [{ sendAt }] = await db.select().from(reminders);
      now = new Date(Math.max(now.getTime() + MINUTE, Math.ceil(sendAt.getTime() / MINUTE) * MINUTE));
    }
    // Ana has each date once, on time.
    expect(got).toEqual(["2027-01-05 19:00 Jan 12", "2027-01-06 19:00 Jan 13", "2027-01-07 19:00 Jan 14", "2027-01-08 19:00 Jan 15"]);
    // Ben's was tried several times, for each date until the next one came, and never for one from before.
    for (const day of ["Jan 12", "Jan 13", "Jan 14", "Jan 15"]) expect(tries.filter((one) => one === day).length, day).toBeGreaterThan(5);
    expect(tries).toEqual([...tries].sort());
  });

  it("comes every time, at the same time of day when the clocks change", async () => {
    await addEvent({ startDate: at("2027-03-12", "19:00"), repeats: "daily" });
    for (let i = 0; i < 4; i++) await expectAt(addDays("2027-03-12", i), "18:45", ["Ana", "Ben", "Cleo"]);
  });

  it("starts with the next time when the first ones have passed", async () => {
    await addEvent({ startDate: at("2026-12-01", "19:00"), repeats: "monthly" });
    await expectAt("2027-02-01", "18:45", ["Ana", "Ben", "Cleo"]);
    await expectAt("2027-03-01", "18:45", ["Ana", "Ben", "Cleo"]);
  });

  it("skips what was missed, keeps what has not started, and goes on from there", async () => {
    await addEvent({ startDate: at("2027-01-05", "19:00"), repeats: "daily", attendees: [ana.id] });
    await tick(() => at("2027-01-09", "18:59")); // off for days, and back a minute before one
    expect(reminded()).toEqual(["Ana"]);
    await tick(() => at("2027-01-09", "19:00"));
    expect(reminded()).toEqual([]);
    await expectAt("2027-01-10", "18:45", ["Ana"]);
  });

  it("catches up at once when the next one is due by then too", async () => {
    // A week ahead of something daily, so one is due every day.
    await addEvent({ startDate: at("2027-01-12", "19:00"), repeats: "daily", reminder: "1week", attendees: [ana.id] });
    await tick(() => at("2027-01-07", "19:30"));
    expect(send.mock.calls.map(([, body]) => JSON.parse(body).body)).toEqual(["Tue, Jan 12, 7:00 PM, Toronto time", "Wed, Jan 13, 7:00 PM, Toronto time", "Thu, Jan 14, 7:00 PM, Toronto time"]);
    reminded();
    await expectAt("2027-01-08", "19:00", ["Ana"]);
  });

  it("comes with the next chore as well", async () => {
    const { id } = await addChore({ repeats: "weekly" });
    await expectAt("2027-01-05", "17:00", ["Ben"]);
    itIsNow("2027-01-05", "17:30");
    await ben.agent.patch(`/api/chores/${id}`).send({ status: "done" }).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 50));
    send.mockClear();
    await expectAt("2027-01-12", "17:00", ["Ben"]);
  });
});
