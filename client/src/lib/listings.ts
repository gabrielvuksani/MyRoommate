import type { ListingDetails, Sent } from "@shared/schema";
import { queryClient } from "./queryClient";

export type Listing = Sent<ListingDetails>;

export const listingPaths = {
  all: "/api/roommate-listings",
  featured: "/api/roommate-listings?featured=true",
  mine: "/api/roommate-listings/my",
  one: (id: string) => `/api/roommate-listings/${id}`,
};

export function refreshListings() {
  return queryClient.invalidateQueries({ predicate: ({ queryKey }) => String(queryKey[0]).startsWith(listingPaths.all) });
}

export const dollars = (amount: number) => `$${amount.toLocaleString("en-US")}`;
