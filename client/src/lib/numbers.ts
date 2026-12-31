import { toCents } from "@shared/money";

/** What each person has paid, in cents. */
export function spentBy(bills: { paidBy: string; amount: string }[]): Map<string, number> {
  const spent = new Map<string, number>();
  for (const { paidBy, amount } of bills) spent.set(paidBy, (spent.get(paidBy) ?? 0) + toCents(amount));
  return spent;
}
