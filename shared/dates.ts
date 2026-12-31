// Days, clock times and repeats, for the server and the browser. A day is text such as
// "2027-01-31", and what time it is depends on the home's time zone, never on where the
// server or the person happens to be.

/** What a calendar and a clock on the wall say. */
export interface WallTime {
  date: string;
  time: string;
}

const DAY = 86_400_000;
const formats = new Map<string, Intl.DateTimeFormat>();

function formatFor(zone: string): Intl.DateTimeFormat {
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    });
    formats.set(zone, format);
  }
  return format;
}

export function isTimeZone(zone: string): boolean {
  try {
    formatFor(zone);
    return true;
  } catch {
    return false;
  }
}

/** Zones people can choose: a city, or UTC. Browsers do not all know the same offsets and old codes. */
export function isCityZone(zone: string): boolean {
  return (zone === "UTC" || /^(?!Etc\/)[A-Z][A-Za-z]+\/\w/.test(zone)) && isTimeZone(zone);
}

/** Some browsers list the old name of these cities, and some people know no other. */
const renamed = [
  ["Calcutta", "Kolkata"], ["Kiev", "Kyiv"], ["Saigon", "Ho Chi Minh City"], ["Ho Chi Minh", "Ho Chi Minh City"],
  ["Katmandu", "Kathmandu"], ["Rangoon", "Yangon"], ["Godthab", "Nuuk"], ["Asmera", "Asmara"], ["Faeroe", "Faroe"],
  ["Coral Harbour", "Atikokan"], ["Enderbury", "Kanton"], ["Ponape", "Pohnpei"], ["Truk", "Chuuk"],
];

/** The city a zone is called after, such as "Toronto" or "Knox, Indiana", and then any other name it has had. */
export function cityNames(zone: string): string[] {
  const [area, ...places] = zone.replaceAll("_", " ").split("/");
  const listed = places.reverse().join(", ") || area;
  const names = renamed.find((pair) => pair.includes(listed));
  return names ? [...names].reverse() : [listed];
}

/** Whose clock a time is on, such as "Toronto time". */
export const clockName = (zone: string): string => `${cityNames(zone)[0]} time`;

export function wallTime(moment: Date | string, zone: string): WallTime {
  const parts = Object.fromEntries(formatFor(zone).formatToParts(new Date(moment)).map(({ type, value }) => [type, value]));
  return { date: `${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export function dayOf(moment: Date | string, zone: string): string {
  return wallTime(moment, zone).date;
}

/** Counts as if clocks never change. */
const count = ({ date, time }: WallTime) => Date.parse(`${date}T${time}Z`);

/**
 * The moment a clock at home shows this. When clocks go forward, a time that is skipped
 * moves on by the same hour. When they go back, a time that comes twice means the first.
 */
export function momentAt(wall: WallTime, zone: string): Date {
  const wanted = count(wall);
  const [before, after] = [-DAY, DAY].map((shift) => {
    const near = wanted + shift;
    return new Date(wanted - (count(wallTime(new Date(near), zone)) - near));
  });
  return count(wallTime(before, zone)) !== wanted && count(wallTime(after, zone)) === wanted ? after : before;
}

/** The moment when a clock in another zone shows what it shows here. */
export function sameClock(moment: Date, from: string, to: string): Date {
  return from === to ? moment : momentAt(wallTime(moment, from), to);
}

export function isDay(value: string | null): value is string {
  return !!value && /^\d{4}-\d\d-\d\d$/.test(value) && new Date(Date.parse(value) || 0).toISOString().startsWith(value);
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10);
}

/** Yesterday to today is 1. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY);
}

/** Null while either one is not filled in. */
export function minutesBetween(start: WallTime, end: WallTime): number | null {
  const minutes = (count(end) - count(start)) / 60_000;
  return Number.isNaN(minutes) ? null : minutes;
}

export function addMinutes(start: WallTime, minutes: number): WallTime | null {
  const moment = new Date(count(start) + minutes * 60_000);
  if (Number.isNaN(moment.getTime())) return null;
  return { date: moment.toISOString().slice(0, 10), time: moment.toISOString().slice(11, 16) };
}

// Repeats

const steps = {
  daily: { name: "Daily", days: 1 },
  weekly: { name: "Weekly", days: 7 },
  biweekly: { name: "Every two weeks", days: 14 },
  monthly: { name: "Monthly", months: 1, shortest: 28 },
  quarterly: { name: "Quarterly", months: 3, shortest: 90 },
  yearly: { name: "Yearly", months: 12, shortest: 365 },
} as const;
export type Repeats = keyof typeof steps;

export const billRepeats = ["weekly", "monthly", "quarterly", "yearly"] as const;
export const choreRepeats = ["daily", "weekly", "biweekly", "monthly"] as const;
export const eventRepeats = ["daily", "weekly", "biweekly", "monthly", "yearly"] as const;

export const repeatName = (repeats: Repeats): string => steps[repeats].name;

/**
 * One date of a series, where 0 is the first. Always counted from the first, so
 * 31 January is followed by 28 February and then 31 March.
 */
function dateInSeries(first: string, repeats: Repeats, index: number): string {
  const step = steps[repeats];
  if ("days" in step) return addDays(first, step.days * index);
  const [year, month, day] = first.split("-").map(Number);
  const last = new Date(Date.UTC(2000, 0, 1));
  last.setUTCFullYear(year, month + step.months * index, 0); // The day before the month after.
  return `${last.toISOString().slice(0, -16)}${String(Math.min(day, last.getUTCDate())).padStart(2, "0")}`;
}

/** Which date of a series is the first one on or after a day. */
function indexFrom(first: string, repeats: Repeats, day: string): number {
  const step = steps[repeats];
  const passed = daysBetween(first, day) / ("days" in step ? step.days : step.months * 31);
  let index = Math.max(0, Math.floor(passed));
  while (dateInSeries(first, repeats, index) < day) index++;
  return index;
}

export function firstDateFrom(first: string, repeats: Repeats, day: string): string {
  return dateInSeries(first, repeats, indexFrom(first, repeats, day));
}

export function nextDateAfter(first: string, repeats: Repeats, day: string): string {
  return firstDateFrom(first, repeats, addDays(day, 1));
}

/** When a new bill comes next: counted from its own date, and never on a day that had passed already. */
export function nextBillDate(first: string, repeats: Repeats, today: string): string {
  const next = nextDateAfter(first, repeats, first);
  return next < today ? firstDateFrom(first, repeats, today) : next;
}

/** When the next chore is due: the same time of day, on the next date after both today and the one just done. */
export function nextDueDate(first: Date, repeats: Repeats, due: Date, now: Date, zone: string): Date {
  const { date, time } = wallTime(first, zone);
  const [dueDay, today] = [dayOf(due, zone), dayOf(now, zone)];
  return momentAt({ date: nextDateAfter(date, repeats, dueDay > today ? dueDay : today), time }, zone);
}

// Events

export interface Occasion {
  startDate: string | Date;
  endDate: string | Date | null;
  repeats?: Repeats | null;
}
type At<T> = Omit<T, "startDate" | "endDate"> & { startDate: string; endDate: string | null };

/** The end of an event. One that would be before its start, in the night when clocks go forward, has no length instead. */
export const endAfter = (start: Date, end: Date): Date => (end < start ? start : end);

/** An event at the same clock times in another zone. */
export function eventOnClock<T extends { startDate: Date; endDate?: Date | null }>(event: T, from: string, to: string) {
  const startDate = sameClock(event.startDate, from, to);
  return { ...event, startDate, endDate: event.endDate ? endAfter(startDate, sameClock(event.endDate, from, to)) : null };
}

/** Whether an event would still be going on when it starts again. */
export function outlastsRepeat({ startDate, endDate, repeats }: Occasion, zone: string): boolean {
  if (!repeats || !endDate) return false;
  const step = steps[repeats];
  const minutes = minutesBetween(wallTime(startDate, zone), wallTime(endDate, zone))!;
  return minutes > ("days" in step ? step.days : step.shortest) * 1440;
}

/** Whether an event takes up any part of some days in a row. Ending at midnight does not count. */
function covers(event: { startDate: string; endDate: string | null }, from: Date, until: Date): boolean {
  const start = new Date(event.startDate);
  return start < until && (new Date(event.endDate ?? event.startDate) > from || start >= from);
}

/**
 * Each time an event takes place during some days in a row, oldest first. Only the
 * first time is stored, and the others keep its clock times and its length.
 */
export function occurrences<T extends Occasion>(event: T, day: string, days: number, zone: string): At<T>[] {
  const from = momentAt({ date: day, time: "00:00" }, zone);
  const until = momentAt({ date: addDays(day, days), time: "00:00" }, zone);
  const once = {
    ...event,
    startDate: new Date(event.startDate).toISOString(),
    endDate: event.endDate && new Date(event.endDate).toISOString(),
  };
  if (!event.repeats) return covers(once, from, until) ? [once] : [];

  const start = wallTime(event.startDate, zone);
  const length = event.endDate ? minutesBetween(start, wallTime(event.endDate, zone))! : 0;
  const found: At<T>[] = [];
  // A long one may have started some days before.
  for (let index = indexFrom(start.date, event.repeats, addDays(day, -Math.ceil(length / 1440))); ; index++) {
    const begins = { date: dateInSeries(start.date, event.repeats, index), time: start.time };
    if (begins.date >= addDays(day, days)) return found;
    const startDate = momentAt(begins, zone);
    const time = {
      ...event,
      startDate: startDate.toISOString(),
      endDate: event.endDate && endAfter(startDate, momentAt(addMinutes(begins, length)!, zone)).toISOString(),
    };
    if (covers(time, from, until)) found.push(time);
  }
}

// Reminders

const leads = {
  "5min": { name: "5 minutes before", minutes: 5 },
  "15min": { name: "15 minutes before", minutes: 15 },
  "30min": { name: "30 minutes before", minutes: 30 },
  "1hour": { name: "1 hour before", minutes: 60 },
  "2hours": { name: "2 hours before", minutes: 120 },
  "1day": { name: "1 day before", days: 1 },
  "1week": { name: "1 week before", days: 7 },
} as const;
export type Reminder = keyof typeof leads;

export const reminders = Object.keys(leads) as [Reminder, ...Reminder[]];
export const choreReminders = reminders.filter((reminder) => reminder !== "1week");
export const reminderName = (reminder: Reminder): string => leads[reminder].name;

/** The last minute of a day, which something that takes all day lasts until. */
export const DAY_END = "23:59";
/** When a day with no time of its own counts from. */
export const MORNING = "09:00";

/** The moment a chore or an event counts from: when it is due or starts, or that morning if it only has a day. */
export function momentOf(moment: Date | string, allDay: boolean | null, zone: string): Date {
  return allDay ? momentAt({ date: dayOf(moment, zone), time: MORNING }, zone) : new Date(moment);
}

/** The first time an event takes place after a moment, counted from the same point as its reminder. */
export function nextEventMoment(event: Occasion & { allDay: boolean | null }, after: Date, zone: string): Date | null {
  if (!event.repeats) {
    const only = momentOf(event.startDate, event.allDay, zone);
    return only > after ? only : null;
  }
  const { date: first, time } = wallTime(event.startDate, zone);
  const momentOn = (date: string) => momentAt({ date, time: event.allDay ? MORNING : time }, zone);
  const day = dayOf(after, zone);
  const soonest = momentOn(firstDateFrom(first, event.repeats, day));
  return soonest > after ? soonest : momentOn(nextDateAfter(first, event.repeats, day));
}

/** When to remind people. A day before is the same time on the clock, also when clocks change in between. */
export function reminderMoment(moment: Date, reminder: Reminder, zone: string): Date {
  const lead = leads[reminder];
  if ("minutes" in lead) return new Date(moment.getTime() - lead.minutes * 60_000);
  const { date, time } = wallTime(moment, zone);
  return momentAt({ date: addDays(date, -lead.days), time }, zone);
}
