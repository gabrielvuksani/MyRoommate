import { isCityZone, wallTime } from "@shared/dates";
import { deviceZone } from "./dates";

export interface ZoneChoice {
  zone: string;
  /** "Toronto", or "Knox, Indiana" */
  city: string;
  /** "Eastern Time" */
  name: string;
  /** Everything people may look for, as words. */
  words: string[];
}

/** Some browsers list the old name of these cities, and some people know no other. */
const renamed = [
  ["Calcutta", "Kolkata"], ["Kiev", "Kyiv"], ["Saigon", "Ho Chi Minh City"], ["Ho Chi Minh", "Ho Chi Minh City"],
  ["Katmandu", "Kathmandu"], ["Rangoon", "Yangon"], ["Godthab", "Nuuk"], ["Asmera", "Asmara"], ["Faeroe", "Faroe"],
  ["Coral Harbour", "Atikokan"], ["Enderbury", "Kanton"], ["Ponape", "Pohnpei"], ["Truk", "Chuuk"],
];

const formats = new Map<string, Intl.DateTimeFormat>();

/** What a clock there shows, and what people call its time. */
function clock(zone: string, now: Date) {
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "longGeneric",
    });
    formats.set(zone, format);
  }
  return Object.fromEntries(format.formatToParts(now).map(({ type, value }) => [type, value]));
}

/** "Tue 7:00 PM" */
export function timeIn(zone: string, now: Date): string {
  const { weekday, hour, minute, dayPeriod } = clock(zone, now);
  return `${weekday} ${hour}:${minute} ${dayPeriod}`;
}

/** Whose clock a time is on, such as "Toronto time". Null when a clock here shows the same. */
export function homeClock(zone: string, moment: Date): string | null {
  const [there, here] = [zone, deviceZone()].map((one) => wallTime(moment, one));
  return there.date === here.date && there.time === here.time ? null : `${zoneChoice(zone).city} time`;
}

/** Lower case and without accents, split where a new word starts. */
const toWords = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[\s,/_-]+/).filter(Boolean);

export function zoneChoice(zone: string): ZoneChoice {
  const [area, ...places] = zone.replaceAll("_", " ").split("/");
  const listed = places.reverse().join(", ") || area;
  const names = renamed.filter((pair) => pair.includes(listed));
  const city = names[0]?.[1] ?? listed;
  const name = clock(zone, new Date()).timeZoneName;
  // "Eastern Time" is also ET, EST and EDT, all year round.
  const letters = (name.match(/\b[A-Z]/g) ?? []).join("");
  const short = [letters, letters.replace(/T$/, "ST"), letters.replace(/T$/, "DT")];
  return { zone, city, name, words: toWords([area, listed, ...names.flat(), name, ...short].join(" ")) };
}

/** Every zone to choose from: the one in use, the one this device is in, and then all of them by city. */
export function zoneChoices(current: string): ZoneChoice[] {
  const all = ["UTC", ...Intl.supportedValuesOf("timeZone")].filter(isCityZone).map(zoneChoice);
  all.sort((a, b) => a.city.localeCompare(b.city));
  const first = [current, ...[deviceZone()].filter(isCityZone)].map(zoneChoice);
  // Once for each city, because the same one can be there under its old and its new name.
  const seen = new Set<string>();
  return [...first, ...all].filter(({ city }) => !seen.has(city) && seen.add(city));
}

/** The ones where every word that was typed starts a word of theirs. A city called that comes first, then a time called that. */
export function findZones(choices: ZoneChoice[], query: string): ZoneChoice[] {
  const typed = toWords(query);
  const isCalled = (text: string) => toWords(text).join(" ").startsWith(typed.join(" "));
  const rank = ({ city, name }: ZoneChoice) => (isCalled(city) ? 0 : isCalled(name) ? 1 : 2);
  const found = choices.filter(({ words }) => typed.every((part) => words.some((word) => word.startsWith(part))));
  return typed.length > 0 ? found.sort((a, b) => rank(a) - rank(b)) : found;
}
