import type { Server } from "http";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db } from "../server/db";
import * as pushService from "../server/deliver";
import { storage } from "../server/storage";
import { startTimer, stopTimer } from "../server/timer";
import { addDays, dayOf } from "../shared/dates";
import { expenses, reminders } from "../shared/schema";
import { addDevice, bill, newHousehold, settle, startApp, ZONE, type Person } from "./helpers";

// Only the clock and the wait for the next minute are made up.
const wait = setTimeout;
const soon = (ms = 150) => new Promise((resolve) => wait(resolve, ms));

let server: Server;
let ana: Person, mallory: Person;
beforeAll(async () => {
  const started = await startApp();
  server = started.server;
  [ana, mallory] = [(await newHousehold(started.url, "Ana", "Ben")).admin, (await newHousehold(started.url, "Mallory", "Dov")).admin];
});
afterAll(() => {
  vi.useRealTimers();
  server.close();
});

const remindOf = async ({ agent, id }: Person, title: string): Promise<string> => {
  const event = { id: crypto.randomUUID(), title, startDate: new Date(Date.now() + 3_600_000), reminder: "30min", attendees: [id] };
  await agent.post("/api/calendar").send(event).expect(200);
  await settle(50); // the news about the new event itself
  return event.id;
};

it("the timer goes on every minute for every home, even while one push service never answers", async () => {
  let answerHers = (_status: number) => {};
  const sent: string[] = [];
  vi.spyOn(pushService, "deliver").mockImplementation(async ({ endpoint }, payload) => {
    sent.push(JSON.parse(payload).title);
    return endpoint.includes(mallory.id) ? new Promise<number>((resolve) => (answerHers = resolve)) : 201;
  });
  await Promise.all([addDevice(ana, ["calendar"]), addDevice(mallory, ["calendar"])]);
  const [hers, dentist] = [await remindOf(mallory, "Hers"), await remindOf(ana, "Dentist")];
  for (const title of ["Rent", "Water"]) {
    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ana.id]: 10 }, { title, repeats: "weekly" })).expect(200);
  }
  const bills = async (title: string) => (await db.select().from(expenses).where(eq(expenses.title, title))).length;
  const billIsDue = (title: string) => db.update(expenses).set({ nextOn: addDays(dayOf(start, ZONE), -7) }).where(eq(expenses.title, title));
  sent.length = 0;

  const start = new Date(Math.ceil(Date.now() / 60_000) * 60_000);
  const due = (id: string, sendAt: Date) => db.update(reminders).set({ sendAt }).where(eq(reminders.eventId, id));
  await billIsDue("Rent");
  await due(hers, start);
  await due(dentist, new Date(start.getTime() + 60_000));
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: start });
  await startTimer(); // which does not wait for a push either
  await soon();
  expect(sent).toEqual(["Hers"]);
  expect([await bills("Rent") > 1, await bills("Water")]).toEqual([true, 1]);

  // The next minute comes by itself, although hers is still in hand.
  await billIsDue("Water");
  vi.advanceTimersByTime(60_000);
  await soon();
  expect(sent).toEqual(["Hers", "Dentist"]);
  expect(await bills("Water")).toBeGreaterThan(1);

  // A stop waits for what is in hand, and plans nothing more.
  let hasStopped = false;
  const stopping = stopTimer().then(() => (hasStopped = true));
  await soon();
  expect(hasStopped).toBe(false);
  answerHers(201);
  await stopping;
  expect(await db.select().from(reminders)).toEqual([]);
  const look = vi.spyOn(storage, "dueBills");
  vi.advanceTimersByTime(10 * 60_000);
  await soon();
  expect(look).not.toHaveBeenCalled();
});
