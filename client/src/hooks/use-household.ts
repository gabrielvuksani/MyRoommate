import { useQuery } from "@tanstack/react-query";
import { dayOf } from "@shared/dates";
import type { HouseholdDetails, Sent } from "@shared/schema";
import { deviceZone } from "@/lib/dates";
import { nullOn } from "@/lib/queryClient";
import { useAuth } from "./use-auth";

/** The household this person lives in, with everyone in it. Null when there is none. */
export function useHousehold() {
  const { user } = useAuth();
  return useQuery<Sent<HouseholdDetails> | null>({
    queryKey: ["/api/households/current"],
    queryFn: nullOn(404),
    enabled: !!user,
  });
}

/** The time zone at home and what day it is there, so everyone who lives there sees the same days. */
export function useHomeTime() {
  const zone = useHousehold().data?.timeZone ?? deviceZone();
  return { zone, today: dayOf(new Date(), zone) };
}
