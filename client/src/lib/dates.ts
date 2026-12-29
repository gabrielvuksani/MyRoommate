/** Whole calendar days from today, where the person is. Yesterday is -1, tomorrow is 1. */
export function daysFromToday(value: string | Date, now = new Date()): number {
  const date = new Date(value);
  const midnight = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.round((midnight(date) - midnight(now)) / 86_400_000);
}

/** A day as YYYY-MM-DD for a date field, in the person's own time zone. */
export function forInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function todayForInput(now = new Date()): string {
  return forInput(now);
}

/** The day a YYYY-MM-DD in the address means, or null when it is not one. */
export function dayFromParam(value: string | null): Date | null {
  const date = new Date(`${value}T00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

interface Occasion {
  startDate: string;
  endDate: string | null;
  allDay?: boolean | null;
}

/** "7:00 PM - 8:00 PM", "All day", or both days for something longer. No end shows only the start. */
export function eventTime({ startDate, endDate, allDay }: Occasion): string {
  const day = (date: Date) => date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const time = (date: Date) => date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const start = new Date(startDate);
  const end = new Date(endDate ?? startDate);
  const sameDay = start.toDateString() === end.toDateString();
  if (allDay) return sameDay ? "All day" : `${day(start)} - ${day(end)}`;
  if (start.getTime() === end.getTime()) return time(start);
  return sameDay ? `${time(start)} - ${time(end)}` : `${day(start)} ${time(start)} - ${day(end)} ${time(end)}`;
}

/** Whether an event takes up any part of a day, or of several days in a row. Ending at midnight does not count. */
export function happensOn(event: Occasion, day: Date, days = 1): boolean {
  const from = startOfDay(day);
  const start = new Date(event.startDate);
  const end = new Date(event.endDate ?? event.startDate);
  return start < addDays(day, days) && (end > from || start >= from);
}

/** What a date field and a time field say. Counting is done as if clocks never change. */
export interface WallTime {
  date: string;
  time: string;
}

const wallClock = ({ date, time }: WallTime) => Date.parse(`${date}T${time}Z`);

/** Null while either one is not filled in. */
export function minutesBetween(start: WallTime, end: WallTime): number | null {
  const minutes = (wallClock(end) - wallClock(start)) / 60_000;
  return Number.isNaN(minutes) ? null : minutes;
}

export function addMinutes(start: WallTime, minutes: number): WallTime | null {
  const moment = new Date(wallClock(start) + minutes * 60_000);
  if (Number.isNaN(moment.getTime())) return null;
  return { date: moment.toISOString().slice(0, 10), time: moment.toISOString().slice(11, 16) };
}

/** Turns a date field and a time field into the exact moment they mean here. */
export function localMoment(date: string, time: string): string {
  return new Date(`${date}T${time}`).toISOString();
}

const monthDay: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };

export function dueLabel(value: string | Date, now = new Date()): string {
  const days = daysFromToday(value, now);
  if (days < -1) return `${-days} days ago`;
  if (days === -1) return "Yesterday";
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days <= 7) return `In ${days} days`;
  return new Date(value).toLocaleDateString("en-US", monthDay);
}

export function pastLabel(value: string | Date, now = new Date()): string {
  const days = -daysFromToday(value, now);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(value).toLocaleDateString("en-US", monthDay);
}

export function availability(room: { availableFrom: string; availableTo: string | null }): string {
  const from = `Available ${dayOnly(room.availableFrom)}`;
  return room.availableTo ? `${from} until ${dayOnly(room.availableTo)}` : from;
}

/** For a day with no time, such as a move-in date. It is the same day everywhere. */
export function dayOnly(value: string | Date): string {
  return new Date(value).toLocaleDateString("en-US", { ...monthDay, year: "numeric", timeZone: "UTC" });
}
