import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addDays, addMinutes, dayFromParam, dayOnly, daysFromToday, dueLabel, eventTime, forInput, happensOn, localMoment, minutesBetween, startOfDay, todayForInput,
} from "../client/src/lib/dates";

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

  it("moves the end of an event with its start, also past midnight and a clock change", () => {
    expect(minutesBetween({ date: "2026-12-29", time: "19:00" }, { date: "2026-12-29", time: "20:00" })).toBe(60);
    expect(addMinutes({ date: "2026-12-31", time: "23:30" }, 60)).toEqual({ date: "2027-01-01", time: "00:30" });
    // Clocks go forward on 14 March 2027, and a 7 pm dinner still ends at 8 pm two days later.
    expect(addMinutes({ date: "2027-03-13", time: "19:00" }, 2 * 24 * 60 + 60)).toEqual({ date: "2027-03-15", time: "20:00" });
    expect(minutesBetween({ date: "", time: "19:00" }, { date: "2026-12-29", time: "20:00" })).toBeNull();
    expect(addMinutes({ date: "2026-12-29", time: "" }, 60)).toBeNull();
  });

  it("knows every day an event covers", () => {
    const day = (value: string) => dayFromParam(value)!;
    const visit = { startDate: localMoment("2026-12-28", "00:00"), endDate: localMoment("2027-01-02", "23:59") };
    expect(["2026-12-27", "2026-12-28", "2026-12-30", "2027-01-02", "2027-01-03"].map((d) => happensOn(visit, day(d)))).toEqual([
      false, true, true, true, false,
    ]);
    const party = { startDate: localMoment("2026-12-31", "20:00"), endDate: localMoment("2027-01-01", "00:00") };
    expect([happensOn(party, day("2026-12-31")), happensOn(party, day("2027-01-01"))]).toEqual([true, false]);
    const reminder = { startDate: localMoment("2026-12-31", "00:00"), endDate: null };
    expect([happensOn(reminder, day("2026-12-31")), happensOn(reminder, day("2026-12-30"))]).toEqual([true, false]);
    // Seven days, not eight.
    const inAWeek = { startDate: localMoment("2027-01-05", "09:00"), endDate: null };
    expect(happensOn(inAWeek, day("2026-12-29"), 7)).toBe(false);
    expect(happensOn(inAWeek, day("2026-12-30"), 7)).toBe(true);
  });

  it("writes when an event is, and only the start when it has no end", () => {
    const at = (time: string, date = "2026-12-29") => localMoment(date, time);
    expect(eventTime({ startDate: at("19:00"), endDate: null })).toBe("7:00 PM");
    expect(eventTime({ startDate: at("19:00"), endDate: at("20:00") })).toBe("7:00 PM - 8:00 PM");
    expect(eventTime({ startDate: at("00:00"), endDate: at("23:59"), allDay: true })).toBe("All day");
    expect(eventTime({ startDate: at("00:00"), endDate: at("23:59", "2027-01-02"), allDay: true })).toBe("Dec 29 - Jan 2");
    expect(eventTime({ startDate: at("22:00"), endDate: at("01:00", "2026-12-30") })).toBe("Dec 29 10:00 PM - Dec 30 1:00 AM");
  });

  it("carries a chosen day in an address and ignores nonsense", () => {
    expect(forInput(dayFromParam("2027-01-31")!)).toBe("2027-01-31");
    expect(forInput(addDays(dayFromParam("2027-03-13")!, 2))).toBe("2027-03-15");
    for (const bad of [null, "", "soon", "2027-13-01"]) expect(dayFromParam(bad)).toBeNull();
    expect(startOfDay(new Date(2026, 11, 29, 22, 30)).getHours()).toBe(0);
  });

  it("shows a move-in day as that day", () => {
    expect(dayOnly("2027-01-01T00:00:00.000Z")).toBe("Jan 1, 2027");
  });
});
