import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowRight, BookOpen, Bus, Calendar, Car, ChevronLeft, ChevronRight, CigaretteOff, Coffee, DollarSign, Dumbbell,
  GraduationCap, Heart, Home, Leaf, MapPin, MessageCircle, Sofa, Sparkle, Star, Trash2, Trees, Users, Utensils, VolumeX,
  WashingMachine, Waves, Wifi, type LucideIcon,
} from "lucide-react";
import { Link, useLocation, useParams } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { availability } from "@/lib/dates";
import { BusyButton, Fleeting } from "@/lib/focus";
import { dollars, listingPaths, refreshListings, type Listing } from "@/lib/listings";
import { formatDisplayName } from "@/lib/nameUtils";
import { apiRequest, nullOn } from "@/lib/queryClient";
import BackButton from "@/components/back-button";
import { Confirm } from "@/components/confirm";
import { waitingFor } from "@/components/load-state";
import { QuickAvatar } from "@/components/ProfileAvatar";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";

const amenityIcons: Record<string, LucideIcon> = {
  WiFi: Wifi, Laundry: WashingMachine, Kitchen: Utensils, Parking: Car, Gym: Dumbbell, Pool: Waves,
  "Near Campus": GraduationCap, "Public Transport": Bus, Furnished: Sofa, Balcony: Trees,
};
const lifestyleIcons: Record<string, LucideIcon> = {
  no_smoking: CigaretteOff, pet_friendly: Heart, vegetarian: Leaf, clean: Sparkle, quiet: VolumeX, social: Coffee,
};

const primaryText = { color: "var(--text-primary)" };
const secondaryText = { color: "var(--text-secondary)" };
const plain = (value: string) => value.replace(/_/g, " ");
const capital = (value: string) => plain(value).replace(/^\w/, (letter) => letter.toUpperCase());
const bigButton = "w-full min-h-12 px-4 flex items-center justify-center text-white font-semibold rounded-2xl shadow-lg";

export default function ListingDetail() {
  const { id } = useParams<{ id: string }>();
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const listingQuery = useQuery<Listing | null>({ queryKey: [listingPaths.one(id)], queryFn: nullOn(404) });

  useEffect(() => {
    window.scrollTo(0, 0);
    const handleScroll = () => setHeaderScrolled(window.scrollY > 10);
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  return (
    <div className="page-container page-transition">
      <div className={`floating-header ${headerScrolled ? "scrolled" : ""}`}>
        <div className="page-header">
          <div className="flex items-center space-x-3">
            <BackButton to="/roommates" />
            <div>
              <h1 className="page-title">Room Details</h1>
              <p className="page-subtitle">More about this room</p>
            </div>
          </div>
        </div>
      </div>
      <div className="content-with-header px-6 space-y-6">
        {waitingFor("this listing", listingQuery) ??
          (listingQuery.data ? (
            <Details listing={listingQuery.data} />
          ) : (
            <Card className="glass-card">
              <CardContent className="p-8 text-center">
                <Home className="w-12 h-12 mx-auto mb-4" style={secondaryText} aria-hidden />
                <h2 className="text-xl font-semibold mb-2" style={primaryText}>This listing is gone</h2>
                <p className="mb-4" style={secondaryText}>It may have been removed because the room is taken.</p>
                <Link href="/roommates" className="inline-block px-6 py-3 rounded-xl font-medium text-white" style={{ background: "var(--primary-fill)" }}>
                  Browse Listings
                </Link>
              </CardContent>
            </Card>
          ))}
      </div>
    </div>
  );
}

function Details({ listing }: { listing: Listing }) {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const removeMutation = useMutation({
    mutationFn: () => apiRequest("DELETE", listingPaths.one(listing.id)),
    onSuccess: () => void refreshListings(),
  });

  const about: [LucideIcon, string][] = [];
  if (listing.genderPreference) about.push([Users, `${capital(listing.genderPreference)} roommates`]);
  if (listing.studentYear && listing.studentYear !== "any") about.push([GraduationCap, `${capital(listing.studentYear)} students`]);
  if (listing.studyHabits) about.push([BookOpen, `${capital(listing.studyHabits)} study habits`]);
  if (listing.socialPreferences) about.push([Coffee, `${capital(listing.socialPreferences)} social style`]);
  for (const value of listing.lifestylePreferences ?? []) about.push([lifestyleIcons[value] ?? Heart, capital(value)]);
  const place: [LucideIcon, string][] = [];
  if (listing.university) place.push([GraduationCap, `Near ${listing.university}`]);
  if (listing.distanceToCampus) place.push([ArrowRight, `${listing.distanceToCampus} to campus`]);

  return (
    // Goes when the room is taken.
    <Fleeting next={() => []} className="space-y-6">
      <Photos listing={listing} />

      <Card className="glass-card">
        <CardContent className="p-6 space-y-6">
          <h2 className="text-2xl font-bold break-words" style={primaryText}>{listing.title}</h2>
          <p className="flex items-start gap-2 text-lg" style={secondaryText}>
            <MapPin className="w-5 h-5 mt-1 shrink-0" style={{ color: "var(--primary)" }} aria-hidden />
            <span className="min-w-0 break-words">
              {[listing.location, listing.city, listing.state].filter(Boolean).join(", ")} {listing.zipCode}
            </span>
          </p>

          <div className="p-4 rounded-2xl" style={{ background: "var(--surface-secondary)" }}>
            <h3 className="flex items-center gap-2 mb-2 text-lg font-bold" style={secondaryText}>
              <DollarSign className="w-5 h-5" style={{ color: "var(--primary)" }} aria-hidden />
              Monthly Rent
            </h3>
            <p className="text-3xl font-bold" style={primaryText}>
              {dollars(listing.rent)}
              <span className="text-lg font-normal" style={secondaryText}>/month</span>
            </p>
            {!!listing.utilities && <p className="text-sm mt-1" style={secondaryText}>+ {dollars(listing.utilities)} utilities</p>}
          </div>

          <div className="flex gap-3 flex-wrap">
            <Badge className="text-sm px-3 py-1 bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border-0">{capital(listing.roomType)} room</Badge>
            <Badge className="text-sm px-3 py-1 bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 border-0">{capital(listing.housingType)}</Badge>
            <Badge className="text-sm px-3 py-1 bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-300 border-0">
              <Calendar className="w-3 h-3 mr-1" aria-hidden />
              {availability(listing)}
            </Badge>
          </div>

          {place.length > 0 && <Facts title="Location Details" facts={place} />}
          {listing.description && (
            <Block title="About this Place">
              <p className="leading-relaxed break-words whitespace-pre-wrap" style={secondaryText}>{listing.description}</p>
            </Block>
          )}
          {about.length > 0 && <Facts title="Lifestyle Preferences" facts={about} />}
          {!!listing.amenities?.length && (
            <Facts title="Amenities" facts={listing.amenities.map((name) => [amenityIcons[name] ?? Home, name])} />
          )}
        </CardContent>
      </Card>

      <Card className="glass-card">
        <CardContent className="p-6 space-y-4">
          <div className="flex items-center gap-4">
            <QuickAvatar user={listing.creator} size="lg" />
            <div>
              <h2 className="font-semibold" style={primaryText}>
                Posted by {formatDisplayName(listing.creator?.firstName ?? null, listing.creator?.lastName ?? null, "the host")}
              </h2>
              <p className="text-sm" style={secondaryText}>
                {new Date(listing.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
              </p>
            </div>
          </div>

          {user && user.id === listing.createdBy ? (
            <Confirm
              trigger={
                <BusyButton isBusy={removeMutation.isPending} className={`${bigButton} bg-red-700 aria-disabled:opacity-60`}>
                  <Trash2 className="w-5 h-5 mr-2" aria-hidden />
                  {removeMutation.isPending ? "Removing…" : "Remove listing"}
                </BusyButton>
              }
              title={`Remove “${listing.title}”?`}
              description="The listing and its photos are deleted. People with the link can no longer open it."
              action="Remove listing"
              onConfirm={() => removeMutation.mutate(undefined, { onSuccess: () => setLocation("/roommates") })}
            />
          ) : (
            listing.contactInfo && (
              <>
                <a href={`mailto:${listing.contactInfo}`} className={`${bigButton} bg-gradient-to-r from-emerald-700 to-cyan-700`}>
                  <MessageCircle className="w-5 h-5 mr-2" aria-hidden />
                  Contact
                </a>
                <p className="text-xs text-center break-words" style={secondaryText}>Opens an email to {listing.contactInfo}</p>
              </>
            )
          )}
        </CardContent>
      </Card>
    </Fleeting>
  );
}

function Photos({ listing: { images, title, featured } }: { listing: Listing }) {
  const [index, setIndex] = useState(0);
  const step = (by: number) => setIndex((index + by + images.length) % images.length);
  const arrow = "absolute top-1/2 -translate-y-1/2 w-11 h-11 bg-black/60 rounded-full flex items-center justify-center text-white";
  return (
    <div className="relative h-64 rounded-3xl overflow-hidden shadow-lg bg-gradient-to-br from-blue-50 to-indigo-100 dark:from-blue-900/20 dark:to-indigo-900/20">
      {images.length === 0 ? (
        <Home className="w-20 h-20 text-blue-400 absolute inset-0 m-auto" aria-hidden />
      ) : (
        <img src={images[index]} alt={`${title}, photo ${index + 1} of ${images.length}`} className="w-full h-full object-cover" />
      )}
      {images.length > 1 && (
        <>
          <button type="button" onClick={() => step(-1)} aria-label="Previous photo" className={`${arrow} left-3`}>
            <ChevronLeft className="w-5 h-5" aria-hidden />
          </button>
          <button type="button" onClick={() => step(1)} aria-label="Next photo" className={`${arrow} right-3`}>
            <ChevronRight className="w-5 h-5" aria-hidden />
          </button>
          <p className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full text-xs text-white bg-black/60">
            {index + 1} of {images.length}
          </p>
        </>
      )}
      {featured && (
        <Badge className="absolute top-4 right-4 bg-gradient-to-r from-yellow-400 to-amber-500 text-amber-950 border-0 shadow-lg px-3 py-1">
          <Star className="w-4 h-4 mr-1" aria-hidden />
          Featured
        </Badge>
      )}
    </div>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <Separator className="mb-6" />
      <h3 className="font-semibold mb-3" style={primaryText}>{title}</h3>
      {children}
    </div>
  );
}

function Facts({ title, facts }: { title: string; facts: [LucideIcon, string][] }) {
  return (
    <Block title={title}>
      <ul className="grid grid-cols-2 gap-3 text-sm" style={secondaryText}>
        {facts.map(([Icon, text]) => (
          <li key={text} className="flex items-center gap-2 min-w-0">
            <Icon className="w-4 h-4 shrink-0" style={{ color: "var(--primary)" }} aria-hidden />
            <span className="min-w-0 break-words">{text}</span>
          </li>
        ))}
      </ul>
    </Block>
  );
}
