// Everything here is in whole cents, and percentages in whole hundredths, so no
// rounding error can move a cent. "12.50" is only how an amount is written down.

/** Reads "12", "12.5" or "12.50" as 1250. Null for anything negative, finer than that, or not a number. */
export function parseHundredths(text: string): number | null {
  const value = text.trim();
  return /^(?=\.?\d)\d{0,8}(\.\d{0,2})?$/.test(value) ? Math.round(Number(value) * 100) : null;
}

/** For amounts that have been checked already, such as those from the server. */
export function toCents(amount: string): number {
  return Math.round(Number(amount) * 100);
}

export function formatCents(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** For the screen, such as "$1,200.00". What people type and what is sent stays plain. */
export function showMoney(cents: number): string {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** Divides an amount by whole-number weights. Leftover cents go to the first shares, one each. */
export function splitByWeight(cents: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0) return weights.map(() => 0);

  const shares = weights.map((weight) => (cents * weight - ((cents * weight) % sum)) / sum);
  let left = cents - shares.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0; i = (i + 1) % shares.length) {
    if (weights[i] > 0) {
      shares[i] += 1;
      left -= 1;
    }
  }
  return shares;
}

export function splitEvenly(cents: number, people: number): number[] {
  return splitByWeight(cents, Array(people).fill(1));
}

export const splitTypes = ["equal", "custom", "percentage"] as const;
export type SplitType = (typeof splitTypes)[number];

/** Each person's share, or null while what was typed for them does not add up to the bill. */
export function sharesFor(type: SplitType, cents: number, typed: (number | null)[]): number[] | null {
  if (type === "equal") return splitEvenly(cents, typed.length);
  const entries = typed.filter((entry) => entry !== null);
  if (entries.length !== typed.length) return null;
  const sum = entries.reduce((a, b) => a + b, 0);
  if (type === "percentage") return sum === 100_00 ? splitByWeight(cents, entries) : null;
  return sum === cents ? entries : null;
}

interface Share {
  userId: string;
  amount: string;
  settled: boolean;
}
interface Bill {
  paidBy: string;
  splits: Share[];
}

/** The one rule for what is still owed. The payer never owes themselves. */
export function isOwed(share: Share, paidBy: string): boolean {
  return !share.settled && share.userId !== paidBy && toCents(share.amount) > 0;
}

export function isSettled({ paidBy, splits }: Bill): boolean {
  return !splits.some((share) => isOwed(share, paidBy));
}

/** What everyone together still owes on a bill. */
export function owedOn({ paidBy, splits }: Bill): number {
  return splits.filter((share) => isOwed(share, paidBy)).reduce((sum, share) => sum + toCents(share.amount), 0);
}

/** What is open between someone and one other person. */
export interface OpenWith {
  userId: string;
  owesYou: number;
  youOwe: number;
}

/** Whether two lists say the same, in whatever order. */
export function sameDebts(...lists: [OpenWith[], OpenWith[]]): boolean {
  const [one, other] = lists.map((debts) => JSON.stringify(debts.map(({ userId, owesYou, youOwe }) => [userId, owesYou, youOwe].join()).sort()));
  return one === other;
}

/** What is still open between one person and each of the others, in both directions. */
export function debtsFor(bills: Bill[], userId: string): OpenWith[] {
  const debts = new Map<string, OpenWith>();
  for (const { paidBy, splits } of bills) {
    for (const share of splits) {
      if (!isOwed(share, paidBy) || (paidBy !== userId && share.userId !== userId)) continue;
      const other = paidBy === userId ? share.userId : paidBy;
      const debt = debts.get(other) ?? { userId: other, owesYou: 0, youOwe: 0 };
      debt[paidBy === userId ? "owesYou" : "youOwe"] += toCents(share.amount);
      debts.set(other, debt);
    }
  }
  return Array.from(debts.values());
}

export function totalsFor(bills: Bill[], userId: string) {
  const debts = debtsFor(bills, userId);
  return {
    owedToYouCents: debts.reduce((sum, debt) => sum + debt.owesYou, 0),
    youOweCents: debts.reduce((sum, debt) => sum + debt.youOwe, 0),
  };
}
