/** Whole calendar days from today, where the person is. Yesterday is -1, tomorrow is 1. */
export function daysFromToday(value: string | Date, now = new Date()): number {
  const date = new Date(value);
  const midnight = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.round((midnight(date) - midnight(now)) / 86_400_000);
}

/** Today as YYYY-MM-DD for a date field, in the person's own time zone. */
export function todayForInput(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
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

/** For a day with no time, such as a move-in date. It is the same day everywhere. */
export function dayOnly(value: string | Date): string {
  return new Date(value).toLocaleDateString("en-US", { ...monthDay, year: "numeric", timeZone: "UTC" });
}
