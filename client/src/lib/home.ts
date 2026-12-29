import type { HouseholdDetails, Sent } from "@shared/schema";
import { nullOn, queryClient } from "./queryClient";

export type HomeDetails = Sent<HouseholdDetails>;
export const homeKey = ["/api/households/current"];
const kept = ["/api/user", ...homeKey];

/** Drops everything loaded for the home before. Only who you are stays, and the home itself, which is new by then. */
function forgetHome() {
  queryClient.removeQueries({ predicate: ({ queryKey }) => !kept.includes(String(queryKey[0])) });
}

/** The home someone lives in, or null. Anyone can be moved out while they look at something else, so this is where it shows. */
export async function fetchHome(...context: Parameters<ReturnType<typeof nullOn>>): Promise<HomeDetails | null> {
  const home: HomeDetails | null = await nullOn(404)(...context);
  const before = queryClient.getQueryData<HomeDetails | null>(homeKey);
  if (before !== undefined && before?.id !== home?.id) forgetHome();
  return home;
}

/** After moving: starts afresh, so even without a connection nothing of the last home is shown as if it were the new one. */
export async function movedHome(): Promise<void> {
  forgetHome();
  await Promise.all([queryClient.resetQueries({ queryKey: homeKey }), queryClient.invalidateQueries({ queryKey: ["/api/user"], exact: true })]);
}
