import { describe, expect, it } from "vitest";
import { createExpenseRequestSchema } from "../shared/schema";
import { splitByWeight, splitEvenly } from "../shared/money";

const cents = (shares: string[]) => shares.reduce((sum, share) => sum + Math.round(Number(share) * 100), 0);

describe("splitting a bill", () => {
  it("never loses or invents a cent", () => {
    expect(splitEvenly(100, 3)).toEqual(["33.34", "33.33", "33.33"]);
    for (const total of [0.01, 0.05, 10, 19.99, 100, 1234.56]) {
      for (let people = 1; people <= 9; people++) expect(cents(splitEvenly(total, people))).toBe(Math.round(total * 100));
    }
  });

  it("follows percentages and leaves out anyone at zero", () => {
    expect(splitByWeight(10.01, [50, 50, 0])).toEqual(["5.01", "5.00", "0.00"]);
  });

  it("refuses shares that do not add up to the bill", () => {
    const bill = (amounts: number[]) =>
      createExpenseRequestSchema.safeParse({
        expense: { title: "Gas", amount: "10", paidBy: "a" },
        splits: amounts.map((amount, i) => ({ userId: `u${i}`, amount })),
      }).success;
    expect(bill([5, 5])).toBe(true);
    expect(bill([5, 4])).toBe(false);
    expect(bill([15, -5])).toBe(false);
  });
});
