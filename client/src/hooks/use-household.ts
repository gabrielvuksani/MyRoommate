import { useQuery } from "@tanstack/react-query";
import type { HouseholdDetails, Sent } from "@shared/schema";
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
