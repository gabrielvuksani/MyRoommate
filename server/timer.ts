import { pushToHousehold } from "./push";
import { billAdded } from "./news";
import { storage, type DueReminder } from "./storage";

const MINUTE = 60_000;
let isStopping = false;
let running = Promise.resolve();

/** One problem is written down and does not keep the rest from happening. */
async function attempt(what: string, work: () => Promise<void>) {
  try {
    await work();
  } catch (error) {
    console.error(`Timer: could not ${what}:`, error);
  }
}

/** Adds each bill whose day has come. After some time off, that can be several of the same series. */
async function addDueBills(now: Date) {
  for (const id of await storage.dueBills(now)) {
    if (isStopping) return;
    await attempt("add a repeating bill", async () => {
      let bill = await storage.addNextBill(id, now);
      while (bill) {
        billAdded(bill);
        bill = await storage.addNextBill(bill.id, now);
      }
    });
  }
}

/** Names the day, because "tomorrow" may be wrong by the time a phone is switched on. */
function writeWhen({ startsAt, timeZone, hasTime }: DueReminder): string {
  return startsAt.toLocaleString("en-US", {
    weekday: "short", month: "short", day: "numeric", timeZone, ...(hasTime && { hour: "numeric", minute: "2-digit" }),
  });
}

async function sendReminders(now: Date) {
  for (const id of await storage.dueReminders(now)) {
    if (isStopping) return;
    await attempt("send a reminder", async () => {
      const reminder = await storage.takeReminder(id, now);
      if (!reminder) return; // Another server has it, or it was deleted.
      const { kind, title, startsAt, householdId, userIds } = reminder;
      if (startsAt > now) {
        await pushToHousehold(householdId, {
          title,
          body: kind === "chore" ? `Due ${writeWhen(reminder)}` : writeWhen(reminder),
          kind,
          tag: id.replaceAll("-", ""), // its own, so two at the same moment both show
          url: kind === "chore" ? "/chores" : "/calendar",
          until: startsAt,
        }, undefined, userIds);
      }
      await storage.finishReminder(reminder, now);
    });
  }
}

const addBills = (now: Date) => attempt("look for repeating bills", () => addDueBills(now));
const remind = (now: Date) => attempt("look for reminders", () => sendReminders(now));

/** Everything that happens by itself. Safe to run twice at once, also on two servers. */
export async function tick(now = new Date()): Promise<void> {
  await Promise.all([addBills(now), remind(now)]);
}

/**
 * Runs now, and then once a minute just after the minute starts. Never overlaps itself.
 * Resolves once missed bills are there, without waiting for the push service.
 */
export async function startTimer(): Promise<void> {
  const now = new Date();
  const bills = addBills(now);
  running = Promise.all([bills, remind(now)]).then(() => void setTimeout(startTimer, MINUTE - (Date.now() % MINUTE)));
  await bills;
}

/** Finishes the bill or reminder in hand, so that a restart does not send it twice. The rest waits for the next start. */
export function stopTimer(): Promise<void> {
  isStopping = true;
  return running;
}
