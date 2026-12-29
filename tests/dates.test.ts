import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addDays, addMinutes, clockName, dayOf, daysBetween, eventOnClock, firstDateFrom, isDay, isTimeZone, minutesBetween,
  momentAt, momentOf, nextBillDate, nextDateAfter, nextDueDate, occurrences, outlastsRepeat, reminderMoment, sameClock, wallTime, type Repeats,
} from "../shared/dates";
import { dayOnly, dueLabel, eventTime, pastLabel, within, writeDate } from "../client/src/lib/dates";

const TORONTO = "America/Toronto";
const at = (date: string, time = "00:00", zone = TORONTO) => momentAt({ date, time }, zone).toISOString();

// The home is in Toronto. The server or the phone may be anywhere.
describe.each(["America/Toronto", "Asia/Tokyo", "UTC"])("days at home, worked out in %s", (device) => {
  const own = process.env.TZ;
  beforeEach(() => void (process.env.TZ = device));
  afterEach(() => void (process.env.TZ = own));

  describe("clock times", () => {
    it("turn into the right moment and back", () => {
      expect(at("2026-12-29", "19:00")).toBe("2026-12-30T00:00:00.000Z");
      expect(at("2027-07-01", "19:00")).toBe("2027-07-01T23:00:00.000Z");
      expect(wallTime("2026-12-30T04:59:00Z", TORONTO)).toEqual({ date: "2026-12-29", time: "23:59" });
      expect(dayOf("2026-12-30T04:59:00Z", TORONTO)).toBe("2026-12-29");
      for (const zone of ["Asia/Kolkata", "Pacific/Kiritimati", "Pacific/Pago_Pago", "Australia/Lord_Howe"]) {
        expect(wallTime(momentAt({ date: "2027-04-04", time: "09:30" }, zone), zone)).toEqual({ date: "2027-04-04", time: "09:30" });
      }
    });

    it("are clear about the hour that is skipped and the hour that comes twice", () => {
      // Clocks go forward on 14 March 2027 at 2:00, and back on 7 November 2027 at 2:00.
      expect(at("2027-03-14", "02:30")).toBe(at("2027-03-14", "03:30"));
      expect(at("2027-11-07", "01:30")).toBe("2027-11-07T05:30:00.000Z"); // the first of the two
      // In Santiago the hour after midnight is the one that is skipped.
      expect(wallTime(momentAt({ date: "2027-09-05", time: "00:00" }, "America/Santiago"), "America/Santiago")).toEqual({ date: "2027-09-05", time: "01:00" });
    });

    it("stay the same in another zone, and an event there never ends before it starts", () => {
      const moved = (date: string, time: string, to: string) => sameClock(momentAt({ date, time }, TORONTO), TORONTO, to).toISOString();
      expect(moved("2027-01-05", "19:00", "Europe/London")).toBe("2027-01-05T19:00:00.000Z");
      expect(moved("2027-07-01", "19:00", "Europe/London")).toBe("2027-07-01T18:00:00.000Z");
      expect(moved("2027-07-01", "00:00", "Pacific/Auckland")).toBe("2027-06-30T12:00:00.000Z");
      // 2:45 is skipped in Toronto that night and moves to 3:45, which is after 3:15.
      const night = { startDate: new Date("2027-03-14T02:45Z"), endDate: new Date("2027-03-14T03:15Z") };
      const { startDate, endDate } = eventOnClock(night, "UTC", TORONTO);
      expect([startDate, endDate].map((moment) => wallTime(moment!, TORONTO).time)).toEqual(["03:45", "03:45"]);
      expect(eventOnClock({ startDate: night.startDate }, "UTC", TORONTO).endDate).toBeNull();
    });

    it("know a real time zone and a real day", () => {
      expect(["America/Toronto", "UTC", "Mars/Olympus", ""].map(isTimeZone)).toEqual([true, true, false, false]);
      expect(["2027-01-31", "2027-02-30", "2027-13-01", "soon", "", null].map(isDay)).toEqual([true, false, false, false, false, false]);
    });
  });

  describe("counting", () => {
    it("is in calendar days, not blocks of 24 hours", () => {
      expect(daysBetween("2027-03-13", "2027-03-15")).toBe(2);
      expect(addDays("2027-03-13", 2)).toBe("2027-03-15");
      expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    });

    it("moves the end of an event with its start, also past midnight and a clock change", () => {
      expect(minutesBetween({ date: "2026-12-29", time: "19:00" }, { date: "2026-12-29", time: "20:00" })).toBe(60);
      expect(addMinutes({ date: "2026-12-31", time: "23:30" }, 60)).toEqual({ date: "2027-01-01", time: "00:30" });
      expect(addMinutes({ date: "2027-03-13", time: "19:00" }, 2 * 24 * 60 + 60)).toEqual({ date: "2027-03-15", time: "20:00" });
      expect(minutesBetween({ date: "", time: "19:00" }, { date: "2026-12-29", time: "20:00" })).toBeNull();
      expect(addMinutes({ date: "2026-12-29", time: "" }, 60)).toBeNull();
    });
  });

  describe("repeats", () => {
    const series = (first: string, repeats: Repeats, length: number) => {
      const days = [first];
      while (days.length < length) days.push(nextDateAfter(first, repeats, days.at(-1)!));
      return days;
    };

    it("come round on the right dates, at every pace", () => {
      expect(series("2026-12-30", "daily", 3)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
      expect(series("2027-03-07", "weekly", 3)).toEqual(["2027-03-07", "2027-03-14", "2027-03-21"]);
      expect(series("2026-12-29", "biweekly", 3)).toEqual(["2026-12-29", "2027-01-12", "2027-01-26"]);
      expect(series("2026-11-15", "monthly", 3)).toEqual(["2026-11-15", "2026-12-15", "2027-01-15"]);
      expect(series("2026-11-30", "quarterly", 4)).toEqual(["2026-11-30", "2027-02-28", "2027-05-30", "2027-08-30"]);
      expect(series("2028-02-29", "yearly", 5)).toEqual(["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
    });

    it("remember the 31st", () => {
      expect(series("2027-01-31", "monthly", 5)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
    });

    it("find their place years later", () => {
      expect(firstDateFrom("2000-01-31", "monthly", "2027-02-01")).toBe("2027-02-28");
      expect(firstDateFrom("2020-02-29", "yearly", "2027-01-01")).toBe("2027-02-28");
      expect(firstDateFrom("2027-05-01", "weekly", "2026-12-29")).toBe("2027-05-01");
    });

    it("never put a new bill on a day that had already passed", () => {
      expect(nextBillDate("2027-01-31", "monthly", "2027-01-31")).toBe("2027-02-28");
      expect(nextBillDate("2026-09-15", "monthly", "2026-12-29")).toBe("2027-01-15");
      expect(nextBillDate("2026-12-01", "monthly", "2027-01-01")).toBe("2027-01-01");
      expect(nextBillDate("2027-06-01", "weekly", "2026-12-29")).toBe("2027-06-08");
    });

    it("make the next chore due after today and after the one just done, at the same time of day", () => {
      const next = (due: string, now: string, repeats: Repeats = "weekly") =>
        nextDueDate(new Date(at("2027-03-01", "18:00")), repeats, new Date(at(due, "18:00")), new Date(at(now, "22:00")), TORONTO).toISOString();
      expect(next("2027-03-08", "2027-03-08")).toBe(at("2027-03-15", "18:00")); // over the clock change
      expect(next("2027-03-08", "2027-03-06")).toBe(at("2027-03-15", "18:00")); // done early
      expect(next("2027-03-08", "2027-03-25")).toBe(at("2027-03-29", "18:00")); // done late
      expect(next("2027-03-08", "2027-03-15")).toBe(at("2027-03-22", "18:00")); // done on the next date
      expect(next("2027-03-08", "2027-03-08", "daily")).toBe(at("2027-03-09", "18:00"));
    });

    it("keep the time of day a chore started with, even after it fell in a skipped hour", () => {
      const first = new Date(at("2027-03-13", "02:30"));
      const skipped = nextDueDate(first, "daily", first, first, TORONTO);
      expect(wallTime(skipped, TORONTO)).toEqual({ date: "2027-03-14", time: "03:30" });
      expect(wallTime(nextDueDate(first, "daily", skipped, skipped, TORONTO), TORONTO)).toEqual({ date: "2027-03-15", time: "02:30" });
    });
  });

  describe("events", () => {
    const event = (start: [string, string], end: [string, string] | null, repeats: Repeats | null = null) => ({
      startDate: at(...start), endDate: end && at(...end), repeats,
    });
    const starts = (of: ReturnType<typeof event>, day: string, days = 1) =>
      occurrences(of, day, days, TORONTO).map(({ startDate }) => Object.values(wallTime(startDate, TORONTO)).join(" "));

    it("show on every day they cover", () => {
      const visit = event(["2026-12-28", "00:00"], ["2027-01-02", "23:59"]);
      expect(["2026-12-27", "2026-12-28", "2026-12-30", "2027-01-02", "2027-01-03"].map((day) => starts(visit, day).length)).toEqual([0, 1, 1, 1, 0]);
      const party = event(["2026-12-31", "20:00"], ["2027-01-01", "00:00"]);
      expect([starts(party, "2026-12-31").length, starts(party, "2027-01-01").length]).toEqual([1, 0]);
      const noEnd = event(["2026-12-31", "00:00"], null);
      expect([starts(noEnd, "2026-12-31").length, starts(noEnd, "2026-12-30").length]).toEqual([1, 0]);
      const inAWeek = event(["2027-01-05", "09:00"], null);
      expect([starts(inAWeek, "2026-12-29", 7).length, starts(inAWeek, "2026-12-30", 7).length]).toEqual([0, 1]);
    });

    it("stay at 7 pm for 2 hours when the clocks change, both ways", () => {
      for (const first of ["2027-03-11", "2027-11-04"]) {
        const dinner = event([first, "19:00"], [first, "21:00"], "daily");
        const days = Array.from({ length: 7 }, (_, i) => addDays(first, i));
        expect(starts(dinner, first, 7)).toEqual(days.map((day) => `${day} 19:00`));
        for (const time of occurrences(dinner, first, 7, TORONTO)) expect(wallTime(time.endDate!, TORONTO).time).toBe("21:00");
      }
    });

    it("never end before they start in the night when the clocks go forward", () => {
      // 2:45 is skipped on 14 March and moves to 3:45, which is after 3:15.
      const feeding = event(["2027-03-13", "02:45"], ["2027-03-13", "03:15"], "daily");
      const times = occurrences(feeding, "2027-03-13", 3, TORONTO).map((time) => [time.startDate, time.endDate!].map((moment) => wallTime(moment, TORONTO).time));
      expect(times).toEqual([["02:45", "03:15"], ["03:45", "03:45"], ["02:45", "03:15"]]);
      const [, night] = occurrences(feeding, "2027-03-13", 3, TORONTO);
      expect(eventTime(night, TORONTO)).toBe("3:45 AM");
      // The other way round, the hour that comes twice only makes it longer.
      const back = event(["2027-11-06", "01:45"], ["2027-11-06", "02:15"], "daily");
      for (const time of occurrences(back, "2027-11-06", 3, TORONTO)) expect(Date.parse(time.endDate!)).toBeGreaterThan(Date.parse(time.startDate));
      // A long one, and one that lasts all day, on the same night.
      const late = event(["2027-03-13", "22:00"], ["2027-03-14", "02:30"], "daily");
      expect(Date.parse(occurrences(late, "2027-03-13", 1, TORONTO)[0].endDate!)).toBe(Date.parse(at("2027-03-14", "03:30")));
    });

    it("repeat for years, and not before they start", () => {
      const rent = event(["2027-01-31", "09:00"], null, "monthly");
      expect(starts(rent, "2026-12-01", 31)).toEqual([]);
      expect(starts(rent, "2027-02-01", 59)).toEqual(["2027-02-28 09:00", "2027-03-31 09:00"]);
      expect(starts(rent, "2031-02-01", 28)).toEqual(["2031-02-28 09:00"]);
      const birthday = event(["2028-02-29", "00:00"], ["2028-02-29", "23:59"], "yearly");
      expect(starts(birthday, "2029-02-28")).toEqual(["2029-02-28 00:00"]);
      expect(starts(birthday, "2032-02-29")).toEqual(["2032-02-29 00:00"]);
      expect(starts(event(["2026-12-29", "10:00"], null, "biweekly"), "2027-01-01", 31)).toEqual(["2027-01-12 10:00", "2027-01-26 10:00"]);
    });

    it("show a long one that began days before", () => {
      const visit = event(["2027-01-01", "18:00"], ["2027-01-04", "10:00"], "monthly");
      expect(starts(visit, "2027-02-03")).toEqual(["2027-02-01 18:00"]);
      expect(starts(visit, "2027-02-05")).toEqual([]);
      const night = event(["2027-01-01", "22:00"], ["2027-01-02", "02:00"], "daily");
      expect(starts(night, "2027-01-05")).toEqual(["2027-01-04 22:00", "2027-01-05 22:00"]);
    });

    it("cannot still be going on when they start again", () => {
      const lasts = (days: number, repeats: Repeats) =>
        outlastsRepeat(event(["2027-11-07", "00:00"], [addDays("2027-11-07", days - 1), "23:59"], repeats), TORONTO);
      expect([lasts(1, "daily"), lasts(2, "daily"), lasts(7, "weekly"), lasts(8, "weekly"), lasts(28, "monthly"), lasts(30, "monthly")]).toEqual([
        false, true, false, true, false, true,
      ]);
    });
  });

  describe("reminders", () => {
    it("count from the start, or from 9 in the morning when there is no time", () => {
      const counts = (time: string, allDay: boolean) => momentOf(at("2027-01-05", time), allDay, TORONTO).toISOString();
      // The last minute of the day is a time like any other.
      for (const time of ["18:00", "23:58", "23:59"]) expect(counts(time, false)).toBe(at("2027-01-05", time));
      for (const time of ["00:00", "23:59"]) expect(counts(time, true)).toBe(at("2027-01-05", "09:00"));
    });

    it("come at the same time of day, also a day or a week before a clock change", () => {
      const dinner = new Date(at("2027-03-14", "19:00"));
      expect(reminderMoment(dinner, "15min", TORONTO).toISOString()).toBe(at("2027-03-14", "18:45"));
      expect(reminderMoment(dinner, "1day", TORONTO).toISOString()).toBe(at("2027-03-13", "19:00"));
      expect(reminderMoment(dinner, "1week", TORONTO).toISOString()).toBe(at("2027-03-07", "19:00"));
      // An hour is always an hour, even when the clock skips one.
      expect(reminderMoment(new Date(at("2027-03-14", "03:30")), "1hour", TORONTO).toISOString()).toBe(at("2027-03-14", "01:30"));
    });
  });

  describe("words on the screen", () => {
    it("say how far away a day is", () => {
      const today = "2026-12-29";
      expect(["2026-12-20", "2026-12-28", "2026-12-29", "2026-12-30", "2027-01-05", "2027-01-06"].map((day) => dueLabel(day, today))).toEqual([
        "9 days ago", "Yesterday", "Today", "Tomorrow", "In 7 days", "Jan 6, 2027",
      ]);
      expect(["2026-12-29", "2026-12-28", "2026-12-25", "2026-12-01"].map((day) => pastLabel(day, today))).toEqual(["Today", "Yesterday", "4 days ago", "Dec 1"]);
      // A bill can be added before its day.
      expect(["2026-12-30", "2027-01-05"].map((day) => pastLabel(day, today))).toEqual(["Dec 30", "Jan 5, 2027"]);
      expect(writeDate("2027-02-01", "2027-01-05")).toBe("Feb 1");
    });

    it("say when an event is, and only the start when it has no end", () => {
      const time = (start: [string, string], end: [string, string] | null, allDay = false) => eventTime({ ...event(start, end), allDay }, TORONTO);
      const event = (start: [string, string], end: [string, string] | null) => ({ startDate: at(...start), endDate: end && at(...end) });
      expect(time(["2026-12-29", "19:00"], null)).toBe("7:00 PM");
      expect(time(["2026-12-29", "19:00"], ["2026-12-29", "20:00"])).toBe("7:00 PM - 8:00 PM");
      expect(time(["2026-12-29", "00:00"], ["2026-12-29", "23:59"], true)).toBe("All day");
      expect(time(["2026-12-29", "00:00"], ["2027-01-02", "23:59"], true)).toBe("Dec 29 - Jan 2");
      expect(time(["2026-12-29", "22:00"], ["2026-12-30", "01:00"])).toBe("Dec 29 10:00 PM - Dec 30 1:00 AM");
    });

    it("mean this calendar week and month, not the last 7 or 30 days", () => {
      const today = "2026-12-02"; // a Wednesday
      expect(["2026-12-01", "2026-11-30", "2025-12-02"].map((day) => within("month", day, today))).toEqual([true, false, false]);
      expect(["2026-11-29", "2026-11-28", "2026-12-05", "2026-12-06"].map((day) => within("week", day, today))).toEqual([true, false, true, false]);
      expect(within("all", "2020-01-01", today)).toBe(true);
    });

    it("show a move-in day as that day", () => {
      expect(dayOnly("2027-01-01T00:00:00.000Z")).toBe("Jan 1, 2027");
    });
  });
});

it("a home's clock is called after its city, by the name it has today", () => {
  const names = ["America/Toronto", "America/New_York", "America/Indiana/Knox", "Asia/Calcutta", "Asia/Kolkata", "UTC"].map(clockName);
  expect(names).toEqual(["Toronto time", "New York time", "Knox, Indiana time", "Kolkata time", "Kolkata time", "UTC time"]);
});
