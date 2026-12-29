import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spentBy } from "../client/src/lib/numbers";
import { returnTo, signInPath } from "../client/src/lib/return-to";
import { findZones, timeIn, zoneChoice, zoneChoices } from "../client/src/lib/time-zones";
import { isCityZone } from "../shared/dates";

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

describe("the list of time zones", () => {
  const own = process.env.TZ;
  beforeEach(() => void (process.env.TZ = "America/Toronto"));
  afterEach(() => void (process.env.TZ = own));
  const search = (query: string) => findZones(zoneChoices("Europe/Lisbon"), query).map(({ city }) => city);

  it("starts with the one in use and the one this device is in, and has every city once", () => {
    const cities = search("");
    expect(cities.slice(0, 2)).toEqual(["Lisbon", "Toronto"]);
    expect(cities.length).toBeGreaterThan(400);
    expect(new Set(cities).size).toBe(cities.length);
    expect(cities.slice(2)).toEqual([...cities.slice(2)].sort((a, b) => a.localeCompare(b)));
    expect(zoneChoices("Asia/Kolkata").filter(({ city }) => city === "Kolkata").map(({ zone }) => zone)).toEqual(["Asia/Kolkata"]);
    for (const { zone } of zoneChoices("Europe/Lisbon")) expect(isCityZone(zone), zone).toBe(true);
  });

  it("never offers what the server would refuse, whatever this device is set to", () => {
    for (const device of ["Etc/GMT+5", "Etc/UTC", "EST5EDT"]) {
      process.env.TZ = device;
      const choices = zoneChoices("Europe/Lisbon");
      expect(choices.filter(({ zone }) => !isCityZone(zone)), device).toEqual([]);
      expect(findZones(choices, "utc").map(({ zone }) => zone), device).toEqual(["UTC"]);
    }
    // The one in use stays on the list, even if nobody could choose it today.
    expect(zoneChoices("Etc/GMT+5")[0].zone).toBe("Etc/GMT+5");
  });

  it("finds a city by its name, old or new, however it is typed", () => {
    for (const typed of ["new york", "New_York", " york new "]) expect(search(typed), typed).toEqual(["New York"]);
    for (const typed of ["sao paulo", "São Paulo"]) expect(search(typed), typed).toEqual(["Sao Paulo"]);
    for (const [typed, city] of [["calcutta", "Kolkata"], ["kolkata", "Kolkata"], ["kiev", "Kyiv"], ["kyiv", "Kyiv"], ["saigon", "Ho Chi Minh City"], ["utc", "UTC"]]) {
      expect(search(typed), typed).toEqual([city]);
    }
    expect(search("knox")).toEqual(["Knox, Indiana"]);
    expect(search("new").slice(0, 2)).toEqual(["New Salem, North Dakota", "New York"]); // and only then Auckland, for New Zealand
    expect(search("atlantis")).toEqual([]);
  });

  it("finds the cities that share a name for their time", () => {
    for (const typed of ["eastern time", "EST", "edt"]) expect(search(typed), typed).toEqual(expect.arrayContaining(["Toronto", "New York"]));
    expect(search("est")).not.toContain("Bucharest");
    expect(search("eastern time").indexOf("New York")).toBeLessThan(search("eastern time").indexOf("Brisbane"));
    expect(search("cet")).toContain("Berlin");
    expect(search("europe")).toContain("Paris");
  });

  it("says what a clock there shows", () => {
    const now = new Date("2027-01-06T00:05:00Z");
    expect(["America/Toronto", "Asia/Kolkata", "Pacific/Auckland", "UTC"].map((zone) => timeIn(zone, now))).toEqual(["Tue 7:05 PM", "Wed 5:35 AM", "Wed 1:05 PM", "Wed 12:05 AM"]);
    expect(zoneChoice("America/Toronto")).toMatchObject({ city: "Toronto", name: "Eastern Time" });
  });
});
