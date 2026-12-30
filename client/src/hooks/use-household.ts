import { useQuery } from "@tanstack/react-query";
import { dayOf } from "@shared/dates";
import { deviceZone } from "@/lib/dates";
import { fetchHome, type HomeDetails } from "@/lib/home";
import { tellApart, type Named } from "@/lib/nameUtils";
import { homeKey } from "@/lib/queryClient";
import { useAuth } from "./use-auth";

/** The household this person lives in, with everyone in it. Null when there is none. */
export function useHousehold() {
  const { user } = useAuth();
  return useQuery<HomeDetails | null>({ queryKey: homeKey, queryFn: fetchHome, enabled: !!user });
}

/** The time zone at home and what day it is there, so everyone who lives there sees the same days. */
export function useHomeTime() {
  const zone = useHousehold().data?.timeZone ?? deviceZone();
  return { zone, today: dayOf(new Date(), zone) };
}

/** What to call everyone at home and whoever else is on the screen, such as people on old bills. See tellApart. */
export function useNames(others: Iterable<Named | null> = []): (id: string) => string {
  const members = useHousehold().data?.members ?? [];
  return tellApart([...members.map(({ user }) => user), ...Array.from(others).filter((person) => person !== null)]);
}
