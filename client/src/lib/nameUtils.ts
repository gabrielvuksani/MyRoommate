// Utility functions for formatting names consistently across the app

export function formatDisplayName(firstName: string | null, lastName: string | null, fallback?: string): string {
  if (!firstName && !lastName) {
    return fallback || '';
  }
  
  if (!firstName) {
    return lastName || '';
  }
  
  if (!lastName) {
    return firstName;
  }
  
  // Format as "FirstName L." for last name initial
  const lastInitial = lastName.charAt(0).toUpperCase() + '.';
  return `${firstName} ${lastInitial}`;
}

export function formatShortName(firstName: string | null, email?: string | null): string {
  if (firstName) {
    return firstName;
  }
  
  if (email) {
    return email.split('@')[0];
  }
  
  return 'User';
}

/** Someone who shows up in a list, on a bill or on a chore. */
export interface Named {
  id: string;
  firstName: string | null;
  lastName: string | null;
}

/** The same four digits on every screen, for two people whose names are the same down to the last letter. */
const numberOf = (id: string) => String([...id].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 10_000, 7)).padStart(4, "0");

/** Each says more than the one before. */
const waysToSay: ((person: Named) => string)[] = [
  ({ firstName, lastName }) => firstName || lastName || "Someone",
  ({ firstName, lastName }) => formatDisplayName(firstName, lastName, "Someone"),
  ({ firstName, lastName }) => [firstName, lastName].filter(Boolean).join(" ") || "Someone",
  (person) => `${waysToSay[2](person)} (${numberOf(person.id)})`,
];

/**
 * What to call each of these people, so that no two of them look the same: the first name, and only where it takes
 * more, "Sam L.", then "Sam Lake", then a number. Give it everyone who is shown together, or two can still be mixed up.
 * Where there is room for it, all of them start with the full name.
 */
export function tellApart(people: Iterable<Named>, { full = false } = {}): (id: string) => string {
  const all = new Map(Array.from(people, (person) => [person.id, { person, way: full ? 2 : 0 }]));
  const say = ({ person, way }: { person: Named; way: number }) => waysToSay[way](person);
  for (let again = true; again; ) {
    again = false;
    const same = new Map<string, { person: Named; way: number }[]>();
    for (const one of all.values()) {
      const name = say(one).toLowerCase();
      same.set(name, [...(same.get(name) ?? []), one]);
    }
    for (const group of same.values()) {
      for (const one of group) {
        if (group.length === 1 || one.way === waysToSay.length - 1) continue;
        one.way++;
        again = true;
      }
    }
  }
  return (id) => (all.has(id) ? say(all.get(id)!) : "Someone");
}

export function getProfileInitials(firstName: string | null, lastName: string | null, email?: string | null): string {
  // For profile pictures, show both initials when available, similar to iOS Contacts
  if (firstName && lastName) {
    return `${firstName[0]}${lastName[0]}`.toUpperCase();
  }
  if (firstName) {
    return firstName[0].toUpperCase();
  }
  if (email) {
    return email[0].toUpperCase();
  }
  return '?';
}
