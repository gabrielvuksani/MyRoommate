import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Home, Plus, Search, Users } from "lucide-react";
import { Link } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { Fleeting } from "@/lib/focus";
import { listingPaths, type Listing } from "@/lib/listings";
import { signInPath } from "@/lib/return-to";
import BackButton from "@/components/back-button";
import { waitingFor } from "@/components/load-state";
import RoommateListingCard from "@/components/roommate-listing-card";
import { SegmentedTabs } from "@/components/segmented-tabs";
import { Card, CardContent } from "@/components/ui/card";

/** Rooms to let. Anyone can look, with or without an account. */
export default function Roommates() {
  const { user } = useAuth();
  const [tab, setTab] = useState<"browse" | "mine">("browse");
  const [headerScrolled, setHeaderScrolled] = useState(false);

  useEffect(() => {
    window.scrollTo(0, 0);
    const handleScroll = () => setHeaderScrolled(window.scrollY > 20);
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const allQuery = useQuery<Listing[]>({ queryKey: [listingPaths.all] });
  const mineQuery = useQuery<Listing[]>({ queryKey: [listingPaths.mine], enabled: !!user });
  const query = tab === "browse" ? allQuery : mineQuery;
  const count = (list?: Listing[]) => (list ? ` (${list.length})` : "");

  return (
    <div className="page-container page-transition">
      <div className={`floating-header ${headerScrolled ? "scrolled" : ""}`}>
        <div className="page-header">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center space-x-4 min-w-0">
              <BackButton to="/" />
              <div className="min-w-0">
                <h1 className="page-title">Find Your Roommates</h1>
                <p className="page-subtitle">Rooms and roommates near you</p>
              </div>
            </div>
            {user && (
              <Link
                href="/add-listing"
                aria-label="Post a listing"
                className="w-11 h-11 shrink-0 bg-gradient-to-br from-blue-500 to-blue-600 rounded-2xl flex items-center justify-center shadow-lg btn-animated"
              >
                <Plus size={20} className="text-white" aria-hidden />
              </Link>
            )}
          </div>
        </div>
      </div>

      <div className="content-with-header px-6 space-y-6">
        {user ? (
          <SegmentedTabs
            label="Listings"
            value={tab}
            onChange={setTab}
            tabs={[
              { value: "browse", label: <><Search className="w-4 h-4 mr-2" aria-hidden />Browse{count(allQuery.data)}</> },
              { value: "mine", label: <><Home className="w-4 h-4 mr-2" aria-hidden />My Listings{count(mineQuery.data)}</> },
            ]}
          />
        ) : (
          <Card className="glass-card">
            <CardContent className="p-5 text-sm" style={{ color: "var(--text-secondary)" }}>
              Have a room to let?{" "}
              <Link href={signInPath("/add-listing")} className="font-semibold underline" style={{ color: "var(--primary)" }}>
                Sign in to post it
              </Link>
            </CardContent>
          </Card>
        )}

        {waitingFor("the listings", query) ??
          (query.data!.length > 0 ? (
            <div className="space-y-4">
              {query.data!.map((listing) => <RoommateListingCard key={listing.id} listing={listing} />)}
            </div>
          ) : (
            <Fleeting as={Card} className="glass-card">
              <CardContent className="p-8 text-center">
                <Users className="w-10 h-10 mx-auto mb-4" style={{ color: "var(--text-secondary)" }} aria-hidden />
                <h2 className="text-lg font-semibold mb-2" style={{ color: "var(--text-primary)" }}>
                  {tab === "browse" ? "No listings yet" : "You have no listings"}
                </h2>
                <p className="mb-4 text-sm" style={{ color: "var(--text-secondary)" }}>
                  {tab === "browse" ? "Be the first to post a room" : "Post a room and find someone to share with"}
                </p>
                <Link
                  href="/add-listing"
                  className="inline-flex items-center px-6 py-3 bg-gradient-to-r from-blue-600 to-cyan-700 text-white rounded-xl font-medium"
                >
                  <Plus className="w-4 h-4 mr-2" aria-hidden />
                  Post Listing
                </Link>
              </CardContent>
            </Fleeting>
          ))}
      </div>
    </div>
  );
}
