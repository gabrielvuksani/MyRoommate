import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dayOnly, daysFromToday, dueLabel, localMoment, todayForInput } from "../client/src/lib/dates";

describe("dates, for someone in Toronto", () => {
  const zone = process.env.TZ;
  beforeEach(() => void (process.env.TZ = "America/Toronto"));
  afterEach(() => void (process.env.TZ = zone));

  it("counts calendar days, not blocks of 24 hours", () => {
    const now = new Date(2026, 11, 29, 9, 0);
    expect(dueLabel(new Date(2026, 11, 30, 23, 59), now)).toBe("Tomorrow");
    expect(dueLabel(new Date(2026, 11, 29, 0, 1), now)).toBe("Today");
    expect(dueLabel(new Date(2026, 11, 20, 18, 0), now)).toBe("9 days ago");
    // Clocks go forward on 14 March 2027.
    expect(daysFromToday(new Date(2027, 2, 15, 0, 30), new Date(2027, 2, 13, 23, 30))).toBe(2);
  });

  it("fills in today's date late in the evening", () => {
    expect(todayForInput(new Date(2026, 11, 29, 22, 30))).toBe("2026-12-29");
  });

  it("sends the moment the person meant", () => {
    expect(localMoment("2026-12-29", "23:59")).toBe("2026-12-30T04:59:00.000Z");
  });

  it("shows a move-in day as that day", () => {
    expect(dayOnly("2027-01-01T00:00:00.000Z")).toBe("Jan 1, 2027");
  });
});
