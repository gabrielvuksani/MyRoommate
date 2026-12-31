import { addDays, daysBetween, occurrences, repeatName, wallTime, type Occasion, type Repeats } from "@shared/dates";

/** For people without a household. Everything at home uses the home's zone, see useHomeTime. */
export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Writes a day, such as "Jan 5", the same way wherever the person is. */
export function writeDay(day: string, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }): string {
  return new Date(day).toLocaleDateString("en-US", { ...options, timeZone: "UTC" });
}

/** "Jan 5", with the year as well when it is not this one. */
export function writeDate(day: string, today: string): string {
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  return writeDay(day, { month: "short", day: "numeric", year: sameYear ? undefined : "numeric" });
}

/** "7:00 PM" on a clock at home. */
export function writeTime(moment: string | Date, zone: string): string {
  return new Date(moment).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone });
}

/** "7:00 PM - 8:00 PM", "All day", or both days for something longer. No end shows only the start. */
export function eventTime(
  { startDate, endDate, allDay }: { startDate: string; endDate: string | null; allDay?: boolean | null },
  zone: string,
): string {
  const time = (moment: string) => writeTime(moment, zone);
  const [start, end] = [wallTime(startDate, zone), wallTime(endDate ?? startDate, zone)];
  const [from, until] = [writeDay(start.date), writeDay(end.date)];
  if (allDay) return start.date === end.date ? "All day" : `${from} - ${until}`;
  if (!endDate || startDate === endDate) return time(startDate);
  return start.date === end.date
    ? `${time(startDate)} - ${time(endDate)}`
    : `${from} ${time(startDate)} - ${until} ${time(endDate)}`;
}

export function dueLabel(day: string, today: string): string {
  const days = daysBetween(today, day);
  if (days < -1) return `${-days} days ago`;
  if (days === -1) return "Yesterday";
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return days <= 7 ? `In ${days} days` : writeDate(day, today);
}

export function pastLabel(day: string, today: string): string {
  const days = daysBetween(day, today);
  if (days < 0) return writeDate(day, today); // a bill can be added before its day
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return days < 7 ? `${days} days ago` : writeDate(day, today);
}

/** A label from above in the middle of a sentence: "Due today", but "Due Jan 12". */
export const inSentence = (label: string): string => label.replace(/^(Today|Tomorrow|Yesterday|In)\b/, (word) => word.toLowerCase());

export type Period = "week" | "month" | "all";

/** Whether a day falls in the calendar week or month of today. Weeks start on Sunday. */
export function within(period: Period, day: string, today: string): boolean {
  if (period === "all") return true;
  if (period === "month") return day.slice(0, 7) === today.slice(0, 7);
  const sunday = (of: string) => addDays(of, -new Date(of).getUTCDay());
  return sunday(day) === sunday(today);
}

export function availability(room: { availableFrom: string; availableTo: string | null }): string {
  const from = `Available ${dayOnly(room.availableFrom)}`;
  return room.availableTo ? `${from} until ${dayOnly(room.availableTo)}` : from;
}

/** For a day with no time, such as a move-in date. It is the same day everywhere. */
export function dayOnly(value: string): string {
  return writeDay(value, { month: "short", day: "numeric", year: "numeric" });
}

/** Everything that takes place during some days in a row, in order. The calendar, Home and Dashboard all ask here. */
export function eventsDuring<T extends Occasion>(events: T[], day: string, days: number, zone: string) {
  return events
    .flatMap((event) => occurrences(event, day, days, zone))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/** "Repeats every two weeks" */
export const repeatText = (repeats: Repeats) => `Repeats ${repeatName(repeats).toLowerCase()}`;
