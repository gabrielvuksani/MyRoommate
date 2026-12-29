import { describe, expect, it } from "vitest";
import { spentBy } from "../client/src/lib/numbers";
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
