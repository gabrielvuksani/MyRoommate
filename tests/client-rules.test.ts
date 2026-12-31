import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spentBy } from "../client/src/lib/numbers";
import { returnTo, signInPath } from "../client/src/lib/return-to";
import { eventColor, eventColors, eventType, eventTypes } from "../client/src/lib/categories";
import { inSentence } from "../client/src/lib/dates";
import { tellApart } from "../client/src/lib/nameUtils";
import { doneBy, sortChores, type ChoreRow } from "../client/src/lib/chores";
import { findZones, homeClock, timeIn, zoneChoice, zoneChoices } from "../client/src/lib/time-zones";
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

it("an event has the color someone chose, or else the one of its kind", () => {
  expect(eventColor({ color: "#10B981", type: "bill" })).toBe("#10B981");
  expect(eventColor({ color: null, type: "bill" })).toBe(eventType("bill").color);
});

it("every kind of event starts with one of the colors on offer", () => {
  expect(eventTypes.filter(({ color }) => !(color in eventColors))).toEqual([]);
});

it("a day in a sentence has a small letter, and a month keeps its capital", () => {
  const labels = ["Today", "Tomorrow", "Yesterday", "In 3 days", "2 days ago", "Jan 12", "Dec 15, 2025"];
  expect(labels.map(inSentence)).toEqual(["today", "tomorrow", "yesterday", "in 3 days", "2 days ago", "Jan 12", "Dec 15, 2025"]);
});

describe("the list of chores", () => {
  const chore = (title: string, more: object) => ({ title, status: "todo", priority: "medium", dueDate: null, completedAt: null, completedBy: null, ...more }) as unknown as ChoreRow;
  const done = (title: string, completedAt: string, completedBy: string) => chore(title, { status: "done", completedAt, completedBy });

  it("starts with what is most urgent, and has the one just finished first among the finished", () => {
    const { open, done: finished } = sortChores([
      done("In November", "2026-11-30T10:00:00Z", "ana"), done("Just now", "2026-12-29T10:00:00Z", "ben"), done("Yesterday", "2026-12-28T10:00:00Z", "ana"),
      chore("Some time", {}), chore("Late", { dueDate: "2020-01-01T10:00:00Z" }), chore("High", { priority: "high" }),
    ]);
    expect(open.map(({ title }) => title)).toEqual(["Late", "High", "Some time"]);
    expect(finished.map(({ title }) => title)).toEqual(["Just now", "Yesterday", "In November"]);
  });

  it("credits whoever did it", () => {
    const all = [{ ...done("Bins", "2026-12-28T10:00:00Z", "ana"), assignedTo: "ben" }, chore("Mop", { assignedTo: "ben" })];
    expect([doneBy(all, "ana").length, doneBy(all, "ben").length]).toEqual([1, 0]);
  });
});

describe("whose clock a time is on", () => {
  const own = process.env.TZ;
  afterEach(() => void (process.env.TZ = own));

  it("is only said when a clock here shows something else", () => {
    const [winter, summer] = [new Date("2027-01-05T00:00:00Z"), new Date("2027-07-05T00:00:00Z")];
    const note = (device: string, moment = winter, home = "America/Toronto") => ((process.env.TZ = device), homeClock(home, moment));
    expect([note("America/Los_Angeles"), note("Europe/London"), note("Asia/Kolkata")]).toEqual(Array(3).fill("Toronto time"));
    expect([note("America/Toronto"), note("America/New_York")]).toEqual([null, null]);
    // Phoenix has the time of Denver in winter only.
    expect([note("America/Phoenix", winter, "America/Denver"), note("America/Phoenix", summer, "America/Denver")]).toEqual([null, "Denver time"]);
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

describe("what people are called where it matters who is meant", () => {
  const person = (id: string, firstName: string | null, lastName: string | null = null) => ({ id, firstName, lastName });
  const names = (...people: ReturnType<typeof person>[]) => people.map(({ id }) => tellApart(people)(id));

  it("is the first name, and more only for those who need it, as much as they need", () => {
    const [ana, lake, wong, lane] = [person("a", "Ana", "Moreau"), person("b", "Sam", "Lake"), person("c", "Sam", "Wong"), person("d", "Sam", "Lane")];
    expect(names(ana, lake)).toEqual(["Ana", "Sam"]);
    expect(names(ana, lake, wong)).toEqual(["Ana", "Sam L.", "Sam W."]);
    expect(names(ana, lake, wong, lane)).toEqual(["Ana", "Sam Lake", "Sam W.", "Sam Lane"]);
    expect(names(lake, person("e", "sam", "Wong"))).toEqual(["Sam L.", "sam W."]); // however it is typed
    expect(names(lake, person("f", "Sam"))).toEqual(["Sam L.", "Sam"]);
    expect(names(lake, wong, person("g", "Sam L."))).toEqual(["Sam Lake", "Sam W.", "Sam L."]); // nobody ends up with a name someone has
  });

  it("is the full name where there is room for it, and more only for those who need it", () => {
    const people = [person("a", "Ana", "Moreau"), person("b", "Sam", "Lake"), person("c", "Sam", "Wong"), person("d", "Alex", "Kim"), person("e", "Alex", "Kim"), person("f", "Lou")];
    const full = people.map(({ id }) => tellApart(people, { full: true })(id));
    expect(full).toEqual(["Ana Moreau", "Sam Lake", "Sam Wong", expect.stringMatching(/^Alex Kim \(\d{4}\)$/), expect.stringMatching(/^Alex Kim \(\d{4}\)$/), "Lou"]);
    expect(full.slice(3, 5)).toEqual(names(...people).slice(3, 5)); // the same as everywhere else
    expect(new Set(full).size).toBe(6);
  });

  it("is never the same for two people, and the number is the same on every screen", () => {
    const [one, two] = [person("V1StGXR8_Z5jdHi6B-myT", "Sam", "Lake"), person("k3Fa9XR8_Z5jdHi6B-myU", "Sam", "Lake")];
    const [first, second] = names(one, two);
    expect(first).toMatch(/^Sam Lake \(\d{4}\)$/);
    expect(second).not.toBe(first);
    expect(names(person("a", "Ana"), two, one)).toEqual(["Ana", second, first]); // in any order, with anyone else
    // Two who have deleted their accounts have no other name left.
    const gone = names(person("x1", "Former member"), person("x2", "Former member"));
    expect(new Set(gone).size).toBe(2);
    for (const name of gone) expect(name).toMatch(/^Former member \(\d{4}\)$/);
  });

  it("is once for each person, however often they are in the list, and never an email", () => {
    const sam = { ...person("b", "Sam", "Lake"), email: "sam@example.com" };
    expect(tellApart([sam, sam, { ...sam }])("b")).toBe("Sam");
    const nameless = { ...person("n", null), email: "nobody@example.com" };
    expect(tellApart([nameless])("n")).toBe("Someone");
    expect(tellApart([])("unknown")).toBe("Someone");
  });
});
