import { isSameMonth, isSameWeek } from "date-fns";
import { toCents } from "@shared/money";

export type Period = "week" | "month" | "all";

/** Whether a moment falls in the calendar week or month it is now. */
export function within(period: Period, moment: Date, now = new Date()): boolean {
  if (period === "week") return isSameWeek(moment, now);
  if (period === "month") return isSameMonth(moment, now);
  return true;
}

/** What each person has paid, in cents. */
export function spentBy(bills: { paidBy: string; amount: string }[]): Map<string, number> {
  const spent = new Map<string, number>();
  for (const { paidBy, amount } of bills) spent.set(paidBy, (spent.get(paidBy) ?? 0) + toCents(amount));
  return spent;
}
