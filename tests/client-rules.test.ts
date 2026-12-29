import { describe, expect, it } from "vitest";
import { spentBy, within } from "../client/src/lib/numbers";
import { returnTo, signInPath } from "../client/src/lib/return-to";

describe("what the dashboard counts", () => {
  it("adds up what each person paid, not what they owe", () => {
    const spent = spentBy([
      { paidBy: "ana", amount: "900.00" },
      { paidBy: "ben", amount: "80.00" },
      { paidBy: "ana", amount: "10.00" },
    ]);
    expect(Object.fromEntries(spent)).toEqual({ ana: 91000, ben: 8000 });
  });

  it("means this calendar week and month, not the last 7 or 30 days", () => {
    const now = new Date(2026, 11, 2, 9); // a Wednesday
    expect(within("month", new Date(2026, 11, 1), now)).toBe(true);
    expect(within("month", new Date(2026, 10, 30), now)).toBe(false);
    expect(within("month", new Date(2025, 11, 2), now)).toBe(false);
    expect(within("week", new Date(2026, 10, 29), now)).toBe(true);
    expect(within("week", new Date(2026, 10, 28, 23, 59), now)).toBe(false);
    expect(within("all", new Date(2020, 0, 1), now)).toBe(true);
  });
});

describe("signing in on the way to a page", () => {
  it("brings people back to the page they wanted", () => {
    const search = new URL(signInPath("/add-event?date=2026-12-31"), "https://app.test").search;
    expect(returnTo("/", search)).toBe("/add-event?date=2026-12-31");
    expect(returnTo("/onboarding", "")).toBe("/onboarding");
  });

  it("never leaves this site", () => {
    for (const next of ["https://evil.test", "//evil.test", "/\\evil.test", "javascript:alert(1)", "evil"]) {
      expect(returnTo("/", `?next=${encodeURIComponent(next)}`), next).toBe("/");
    }
  });
});
