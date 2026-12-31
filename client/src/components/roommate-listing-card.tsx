import { Calendar, Home, MapPin, Star } from "lucide-react";
import { Link } from "wouter";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import { availability } from "@/lib/dates";
import { Fleeting } from "@/lib/focus";
import { dollars, type Listing } from "@/lib/listings";
import { formatDisplayName } from "@/lib/nameUtils";
import { QuickAvatar } from "./ProfileAvatar";

const plain = (value: string) => value.replace(/_/g, " ");

/** The whole card opens the listing. Compact leaves out the description and amenities. */
export default function RoommateListingCard({ listing, compact = false }: { listing: Listing; compact?: boolean }) {
  const { user } = useAuth();
  const amenities = listing.amenities ?? [];
  return (
    <Fleeting as={Card} className="glass-card relative overflow-hidden focus-within:ring-2 focus-within:ring-[var(--primary)]">
      <CardContent className="p-0">
        <div className="relative h-48 bg-gradient-to-br from-blue-50 to-indigo-100 dark:from-blue-900/20 dark:to-indigo-900/20">
          {listing.images.length > 0 ? (
            <img src={listing.images[0]} alt="" loading="lazy" className="w-full h-full object-cover" />
          ) : (
            <div className="flex items-center justify-center h-full">
              <Home className="w-12 h-12 text-blue-400" aria-hidden />
            </div>
          )}
          {listing.featured && (
            <Badge className="absolute top-3 right-3 bg-gradient-to-r from-yellow-400 to-amber-500 text-amber-950 border-0 shadow-lg">
              <Star className="w-3 h-3 mr-1" aria-hidden />
              Featured
            </Badge>
          )}
          <Badge className="absolute bottom-3 left-3 border-0 shadow-lg" style={{ background: "var(--popover-surface)", color: "var(--text-primary)" }}>
            {dollars(listing.rent)}/mo
          </Badge>
        </div>

        <div className="p-4 space-y-3">
          <h2 className="font-semibold text-lg line-clamp-2 break-words" style={{ color: "var(--text-primary)" }}>
            <Link href={`/listings/${listing.id}`} className="after:absolute after:inset-0">{listing.title}</Link>
          </h2>
          <p className="flex items-center text-sm" style={{ color: "var(--text-secondary)" }}>
            <MapPin className="w-4 h-4 mr-1 flex-shrink-0" aria-hidden />
            <span className="line-clamp-1">{listing.location}, {listing.city}</span>
          </p>
          <div className="flex gap-2 flex-wrap">
            <Badge className="text-xs capitalize bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border-0">{plain(listing.roomType)}</Badge>
            <Badge className="text-xs capitalize bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 border-0">{plain(listing.housingType)}</Badge>
          </div>
          {!compact && listing.description && (
            <p className="text-sm line-clamp-2 break-words" style={{ color: "var(--text-secondary)" }}>{listing.description}</p>
          )}
          <p className="flex items-center text-sm" style={{ color: "var(--text-secondary)" }}>
            <Calendar className="w-4 h-4 mr-1 flex-shrink-0" aria-hidden />
            {availability(listing)}
          </p>
          <div className="flex items-center justify-between gap-3 pt-2 min-h-[52px]" style={{ borderTop: "1px solid var(--border-strong)" }}>
            <div className="flex items-center space-x-2 min-w-0">
              <QuickAvatar user={listing.creator} size="sm" />
              <span className="text-sm truncate" style={{ color: "var(--text-secondary)" }}>
                {formatDisplayName(listing.creator?.firstName ?? null, listing.creator?.lastName ?? null, "Host")}
              </span>
            </div>
            {listing.contactInfo && user?.id !== listing.createdBy && (
              <a
                href={`mailto:${listing.contactInfo}`}
                aria-label={`Contact about ${listing.title}`}
                className="relative z-10 min-h-11 px-4 flex items-center rounded-xl text-xs font-medium text-white bg-gradient-to-r from-blue-600 to-cyan-700"
              >
                Contact
              </a>
            )}
          </div>
          {!compact && amenities.length > 0 && (
            <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
              {amenities.slice(0, 3).join(", ")}
              {amenities.length > 3 && ` and ${amenities.length - 3} more`}
            </p>
          )}
        </div>
      </CardContent>
    </Fleeting>
  );
}
