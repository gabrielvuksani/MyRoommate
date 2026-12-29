import type { Server } from "http";
import webpush from "web-push";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../server/db";
import { storage } from "../server/storage";
import { tick } from "../server/timer";
import { addDays, momentAt } from "../shared/dates";
import { pushSubscriptions, reminders } from "../shared/schema";
import { addDevice, moveIn, newAddress, signUp, startApp, ZONE, type Person } from "./helpers";

let server: Server;
let url: string;
let ana: Person, ben: Person, cleo: Person;
const send = vi.spyOn(webpush, "sendNotification");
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
  await cleo.agent.post("/api/households/join").set("X-Forwarded-For", newAddress()).send({ inviteCode, confirmDelete: true }).expect(200);
  await Promise.all([ana, ben, cleo].map((person) => addDevice(person)));
  send.mockReset().mockResolvedValue({ statusCode: 201, body: "", headers: {} });
});
afterEach(async () => {
  await Promise.all([db.delete(reminders), db.delete(pushSubscriptions)]);
  vi.useRealTimers();
});

const post = async (path: string, body: object) => {
  const saved = (await ana.agent.post(path).send(body).expect(200)).body;
  await new Promise((resolve) => setTimeout(resolve, 50)); // the news about the new thing itself
  send.mockClear();
  return saved;
};
const addChore = (more: object = {}) => post("/api/chores", { title: "Bins", assignedTo: ben.id, dueDate: at("2027-01-05", "18:00"), reminder: "1hour", ...more });
const addEvent = (more: object = {}) => post("/api/calendar", { title: "Dinner", startDate: at("2027-01-05", "19:00"), reminder: "15min", ...more });

/** The one minute it should come, and not the one before. */
async function expectAt(date: string, time: string, who: string[]) {
  const moment = at(date, time);
  await tick(new Date(moment.getTime() - 1));
  expect(reminded(), `just before ${date} ${time}`).toEqual([]);
  await tick(moment);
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
    const sent = send.mock.calls.map(([, body, options]) => ({ ...JSON.parse(body as string), ttl: options!.TTL, topic: options!.topic }));
    expect(sent).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: "Bins", body: "Due Tue, Jan 5, 6:00 PM", url: "/chores", ttl: 3600 }),
      expect.objectContaining({ title: "Dinner", body: "Tue, Jan 5, 7:00 PM", url: "/calendar", ttl: 7200 }),
    ]));
    // Push services take at most 32 of these characters, and the same topic would replace the other one.
    for (const { topic } of sent) expect(topic).toMatch(/^[\w-]{1,32}$/);
    expect(new Set(sent.map(({ topic }) => topic)).size).toBe(2);
  });

  it("counts from 9 in the morning when there is only a day", async () => {
    await addChore({ dueDate: at("2027-01-06", "23:59") });
    await expectAt("2027-01-06", "08:00", ["Ben"]);
    await addEvent({ allDay: true, startDate: at("2027-01-06", "00:00"), endDate: at("2027-01-07", "23:59"), reminder: "1day" });
    await tick(new Date(at("2027-01-05", "09:00").getTime() - 1));
    expect(reminded()).toEqual([]);
    await tick(at("2027-01-05", "09:00"));
    expect(JSON.parse(send.mock.calls[0][1] as string).body).toBe("Wed, Jan 6");
  });

  it("is sent once", async () => {
    await addChore();
    for (const time of ["17:00", "17:01", "17:30"]) await tick(at("2027-01-05", time));
    expect(reminded()).toEqual(["Ben"]);
  });

  it("is still sent late if the thing has not started, and dropped if it has", async () => {
    await addChore();
    await tick(at("2027-01-05", "17:59"));
    expect(reminded()).toEqual(["Ben"]);
    await addChore();
    await tick(at("2027-01-05", "18:00"));
    expect(reminded()).toEqual([]);
    expect(await db.select().from(reminders)).toEqual([]);
  });

  it("comes after all when the server stopped while sending it", async () => {
    await addChore();
    const [id] = await storage.dueReminders(at("2027-01-05", "17:00"));
    await storage.takeReminder(id, at("2027-01-05", "17:00")); // and then nothing more
    await tick(at("2027-01-05", "17:04"));
    expect(reminded()).toEqual([]);
    await tick(at("2027-01-05", "17:05"));
    await tick(at("2027-01-05", "17:11"));
    expect(reminded()).toEqual(["Ben"]);
  });

  it("follows what each device wants to hear about", async () => {
    await db.delete(pushSubscriptions);
    await addDevice(ana, ["message", "expense"]);
    await addDevice(ben, ["chore"]);
    await addChore({ assignedTo: null });
    await addEvent();
    await tick(at("2027-01-05", "17:00"));
    expect(reminded()).toEqual(["Ben"]);
    await tick(at("2027-01-05", "18:45"));
    expect(reminded()).toEqual([]);
  });

  it("does not come once the chore is done, deleted or moved to another day", async () => {
    const [done, gone, moved] = [await addChore(), await addChore(), await addChore()];
    await ben.agent.patch(`/api/chores/${done.id}`).send({ status: "done" }).expect(200);
    await ben.agent.delete(`/api/chores/${gone.id}`).expect(200);
    await ben.agent.patch(`/api/chores/${moved.id}`).send({ dueDate: at("2027-01-08", "18:00") }).expect(200);
    send.mockClear();
    await tick(at("2027-01-05", "17:00"));
    expect(reminded()).toEqual([]);
    await ben.agent.patch(`/api/chores/${done.id}`).send({ status: "todo" }).expect(200);
    await expectAt("2027-01-05", "17:00", ["Ben"]);
    await expectAt("2027-01-08", "17:00", ["Ben"]);
  });

  it("does not go to someone who has moved out", async () => {
    await addChore();
    await addEvent({ attendees: [ana.id, ben.id] });
    await ben.agent.post("/api/households/leave").send({}).expect(200);
    send.mockClear();
    await expectAt("2027-01-05", "17:00", ["Ana", "Cleo"]); // the chore is for anyone now
    await expectAt("2027-01-05", "18:45", ["Ana"]);
  });

  it("is not sent for something made after its moment had passed", async () => {
    await addEvent({ startDate: at("2027-01-04", "12:10") });
    await tick(at("2027-01-04", "12:01"));
    expect(reminded()).toEqual([]);
  });
});

describe("a reminder that repeats", () => {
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
    await tick(at("2027-01-09", "18:50")); // off for days, and back ten minutes before one
    expect(reminded()).toEqual([]);
    await tick(at("2027-01-09", "18:51"));
    expect(reminded()).toEqual(["Ana"]);
    await expectAt("2027-01-10", "18:45", ["Ana"]);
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
