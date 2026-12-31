import { clockName } from "@shared/dates";
import { pushToHousehold, type Sent } from "./push";
import { billAdded } from "./news";
import { storage, type DueReminder } from "./storage";
import { removePhoto, storesPhotos } from "./supabase";

const MINUTE = 60_000;
/** Asked again at every step, because the step before may have taken a while. */
type Clock = () => Date;
const realClock: Clock = () => new Date();

let isStopping = false;
let nextMinute: ReturnType<typeof setTimeout> | undefined;
/** What is being done right now, also from a minute ago. */
const running = new Set<Promise<unknown>>();
/** Homes whose reminders from a minute ago are still going out. */
const busyHomes = new Set<string>();

/** One problem is written down and does not keep the rest from happening. */
async function attempt(what: string, work: () => Promise<void>) {
  try {
    await work();
  } catch (error) {
    console.error(`Timer: could not ${what}:`, error);
  }
}

/** Adds each bill whose day has come. After some time off, that can be several of the same series. */
async function addDueBills(clock: Clock) {
  for (const id of await storage.dueBills(clock())) {
    if (isStopping) return;
    await attempt("add a repeating bill", async () => {
      let bill = await storage.addNextBill(id, clock());
      while (bill) {
        billAdded(bill);
        bill = await storage.addNextBill(bill.id, clock());
      }
    });
  }
}

/** Names the day, because "tomorrow" may be wrong by the time a phone is switched on, and whose clock the time is on. */
function writeWhen({ startsAt, timeZone, allDay }: DueReminder): string {
  const day = { weekday: "short", month: "short", day: "numeric", timeZone } as const;
  if (allDay) return startsAt.toLocaleString("en-US", day);
  return `${startsAt.toLocaleString("en-US", { ...day, hour: "numeric", minute: "2-digit" })}, ${clockName(timeZone)}`;
}

/** Sends a reminder and moves it on. After some time off, the next one of a repeating event can be due already, and goes out too. */
async function remind(id: string, clock: Clock) {
  while (!isStopping) {
    const reminder = await storage.takeReminder(id, clock());
    if (!reminder) return; // It is not due any more, another server has it, or it was deleted.
    const { kind, title, startsAt, householdId, userIds, sentTo } = reminder;
    let sent: Sent = { to: [], tryAgain: false };
    if (startsAt > clock()) {
      sent = await pushToHousehold(householdId, {
        title,
        body: kind === "chore" ? `Due ${writeWhen(reminder)}` : writeWhen(reminder),
        kind,
        about: ["reminder", id, startsAt.toISOString()], // each date of a repeating event is its own
        url: kind === "chore" ? "/chores" : "/calendar",
        until: startsAt,
      }, { only: userIds, notAgain: sentTo });
    }
    await storage.finishReminder(reminder, sent, clock());
  }
}

/** Each home waits for its own pushes only. */
async function sendReminders(clock: Clock, busy: Set<string>) {
  const homes = new Map<string, string[]>();
  for (const { id, householdId } of await storage.dueReminders(clock())) homes.set(householdId, [...(homes.get(householdId) ?? []), id]);
  await Promise.all(
    [...homes].filter(([home]) => !busy.has(home)).map(async ([home, ids]) => {
      busy.add(home);
      for (const id of ids) await attempt("send a reminder", () => remind(id, clock));
      busy.delete(home);
    }),
  );
}

/** Removes the photos nobody uses any more. One that could not be removed is tried again next time. */
async function removePhotos(clock: Clock) {
  if (!storesPhotos) return;
  for (const url of await storage.photosToRemove(clock())) {
    if (isStopping) return;
    await attempt("remove a photo", async () => {
      await removePhoto(url);
      await storage.photoRemoved(url);
    });
  }
}

const addBills = (clock: Clock) => attempt("look for repeating bills", () => addDueBills(clock));
/** Everything but the bills. None of it waits for another part. */
const doTheRest = (clock: Clock, busy: Set<string>) => [
  attempt("look for reminders", () => sendReminders(clock, busy)),
  attempt("look for photos to remove", () => removePhotos(clock)),
];

/** Everything that happens by itself. Safe to run twice at once, also on two servers. */
export async function tick(clock = realClock): Promise<void> {
  await Promise.all([addBills(clock), ...doTheRest(clock, new Set())]);
}

/**
 * Runs now, and then once a minute just after the minute starts, however long the last one takes.
 * Resolves once missed bills are there, without waiting for anything outside this server.
 */
export async function startTimer(): Promise<void> {
  nextMinute = setTimeout(startTimer, MINUTE - (Date.now() % MINUTE));
  const bills = addBills(realClock);
  for (const work of [bills, ...doTheRest(realClock, busyHomes)]) {
    running.add(work);
    void work.finally(() => running.delete(work));
  }
  await bills;
}

/** Finishes what is in hand, so that a restart does not send it twice. The rest waits for the next start. */
export async function stopTimer(): Promise<void> {
  isStopping = true;
  clearTimeout(nextMinute);
  await Promise.all(running);
}
