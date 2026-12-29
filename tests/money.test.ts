import { describe, expect, it } from "vitest";
import { createExpenseRequestSchema } from "../shared/schema";
import { debtsFor, formatCents, isOwed, isSettled, parseHundredths, sharesFor, splitByWeight, splitEvenly, totalsFor } from "../shared/money";

const sum = (shares: number[]) => shares.reduce((a, b) => a + b, 0);

describe("splitting a bill", () => {
  it("never loses or invents a cent", () => {
    expect(splitEvenly(100_00, 3)).toEqual([3334, 3333, 3333]);
    for (const total of [1, 5, 1000, 1999, 10000, 123456, 9_999_999_999]) {
      for (let people = 1; people <= 9; people++) expect(sum(splitEvenly(total, people))).toBe(total);
    }
  });

  it("gives each person exactly their percentage", () => {
    expect(splitByWeight(1000_00, [3040, 6960])).toEqual([304_00, 696_00]);
    for (let percent = 2000; percent <= 8000; percent++) {
      expect(splitByWeight(100_00, [percent, 10_000 - percent])).toEqual([percent, 10_000 - percent]);
    }
  });

  it("gives leftover cents to the first shares and nothing to anyone at zero", () => {
    expect(splitByWeight(1001, [5000, 5000, 0])).toEqual([501, 500, 0]);
    expect(splitByWeight(1001, [0, 5000, 5000])).toEqual([0, 501, 500]);
  });

  it("works out shares only when what was typed adds up", () => {
    expect(sharesFor("equal", 1000, [null, null, null])).toEqual([334, 333, 333]);
    expect(sharesFor("custom", 1000, [500, 500])).toEqual([500, 500]);
    expect(sharesFor("custom", 1000, [500, 499])).toBeNull();
    expect(sharesFor("percentage", 1000, [5000, 5000])).toEqual([500, 500]);
    expect(sharesFor("percentage", 1000, [5000, 4999])).toBeNull();
    expect(sharesFor("custom", 1000, [1000, null])).toBeNull();
  });
});

describe("reading an amount", () => {
  it("takes whole cents and refuses everything else", () => {
    expect(["12", "12.5", "12.50", " 0.07 ", ".5", "99999999.99"].map(parseHundredths)).toEqual([1200, 1250, 1250, 7, 50, 9_999_999_999]);
    for (const bad of ["", ".", "-5", "3.333", "1e3", "12,50", "999999999", "abc"]) expect(parseHundredths(bad), bad).toBeNull();
    expect(formatCents(1205)).toBe("12.05");
  });
});

describe("a bill sent to the server", () => {
  const bill = (amounts: (string | number)[], expense = {}) =>
    createExpenseRequestSchema.safeParse({
      expense: { id: crypto.randomUUID(), title: "Gas", amount: "10", paidBy: "a", date: "2026-12-29", ...expense },
      splits: amounts.map((amount, i) => ({ userId: `u${i}`, amount })),
    }).success;

  it("needs shares that add up, none negative or finer than a cent", () => {
    expect(bill([5, 5])).toBe(true);
    expect(bill([5, 4])).toBe(false);
    expect(bill([15, -5])).toBe(false);
    expect(bill(["3.333", "3.333", "3.334"])).toBe(false);
    expect(bill([5, 5], { amount: "10.001" })).toBe(false);
    expect(bill([0], { amount: 0 })).toBe(false);
  });

  it("needs a real day and only fields it knows", () => {
    for (const date of ["", "not-a-date", "2026-02-30", null]) expect(bill([10], { date }), String(date)).toBe(false);
    expect(bill([10], { notes: "Meter reading 4471" })).toBe(true);
    expect(bill([10], { description: "lost before" })).toBe(false);
    expect(bill([10], { receiptUrl: "javascript:alert(1)" })).toBe(false);
  });
});

describe("what is still owed", () => {
  const share = (userId: string, amount: string, settled = false) => ({ userId, amount, settled });

  it("leaves out the payer, zero shares and settled shares", () => {
    expect(isOwed(share("ben", "5.00"), "ana")).toBe(true);
    expect(isOwed(share("ana", "5.00"), "ana")).toBe(false);
    expect(isOwed(share("ben", "0.00"), "ana")).toBe(false);
    expect(isOwed(share("ben", "5.00", true), "ana")).toBe(false);
  });

  it("calls a bill settled once the others have paid", () => {
    const splits = [share("ana", "5.01"), share("ben", "5.00"), share("cleo", "0.00")];
    expect(isSettled({ paidBy: "ana", splits })).toBe(false);
    splits[1].settled = true;
    expect(isSettled({ paidBy: "ana", splits })).toBe(true);
  });

  it("keeps two debts that cancel out, and a one cent difference", () => {
    const bills = [
      { paidBy: "ana", splits: [share("ben", "10.01")] },
      { paidBy: "ben", splits: [share("ana", "10.00")] },
      { paidBy: "ana", splits: [share("cleo", "7.00")] },
      { paidBy: "cleo", splits: [share("ana", "7.00")] },
      { paidBy: "ben", splits: [share("cleo", "99.00")] },
    ];
    expect(debtsFor(bills, "ana")).toEqual([
      { userId: "ben", owesYou: 1001, youOwe: 1000 },
      { userId: "cleo", owesYou: 700, youOwe: 700 },
    ]);
    expect(totalsFor(bills, "ana")).toEqual({ owedToYouCents: 1701, youOweCents: 1700 });
  });
});
