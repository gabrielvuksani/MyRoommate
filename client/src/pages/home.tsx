import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle, ArrowRight, Award, BarChart3, Calendar, CheckSquare, DollarSign, Home as HomeIcon, MessageCircle, Plus,
  Search, Target, TrendingUp, Users, type LucideIcon,
} from "lucide-react";
import { Link } from "wouter";
import { dayOf, daysBetween } from "@shared/dates";
import { showMoney } from "@shared/money";
import type { CalendarEventDetails, ChoreDetails, HouseholdDetails, Sent } from "@shared/schema";
import { useAuth } from "@/hooks/use-auth";
import { useHomeTime, useHousehold } from "@/hooks/use-household";
import { dueLabel, eventsDuring, eventTime } from "@/lib/dates";
import { listingPaths, type Listing } from "@/lib/listings";
import { formatShortName } from "@/lib/nameUtils";
import { apiRequest } from "@/lib/queryClient";
import { waitingFor } from "@/components/load-state";
import { QuickAvatar } from "@/components/ProfileAvatar";
import RoommateListingCard from "@/components/roommate-listing-card";
import { Card, CardContent } from "@/components/ui/card";

const primaryText = { color: "var(--text-primary)" };
const secondaryText = { color: "var(--text-secondary)" };

export default function Home() {
  const user = useAuth().user!;
  const household = useHousehold().data;
  const [headerScrolled, setHeaderScrolled] = useState(false);

  useEffect(() => {
    window.scrollTo(0, 0);
    const handleScroll = () => setHeaderScrolled(window.scrollY > 10);
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <div className="page-container page-transition">
      <div className={`floating-header ${headerScrolled ? "scrolled" : ""}`}>
        <div className="page-header">
          <div className="flex items-center justify-between gap-3">
            <div className="flex-1 min-w-0">
              <h1 className="page-title break-words">
                {household ? greeting : "Welcome back"}, {formatShortName(user.firstName, null, user.email)}
              </h1>
              <p className="page-subtitle truncate">{household ? household.name : "Find a room or a household"}</p>
            </div>
            <Link href="/profile" className="flex-shrink-0 rounded-2xl shadow-lg btn-animated">
              <span className="sr-only">Settings</span>
              <span aria-hidden>
                <QuickAvatar user={user} size="lg" className="rounded-2xl" />
              </span>
            </Link>
          </div>
        </div>
      </div>
      <div className="content-with-header px-6 space-y-6">
        {household ? <Overview household={household} /> : <NoHousehold wasRemoved={!!user.wasKickedFromHousehold} />}
      </div>
    </div>
  );
}

function ViewAll({ href, what }: { href: string; what: string }) {
  return (
    <Link
      href={href}
      aria-label={`View all ${what}`}
      className="shrink-0 min-h-11 flex items-center space-x-2 px-4 rounded-xl btn-animated text-sm font-medium"
      style={{ background: "var(--surface-secondary)", color: "var(--text-secondary)" }}
    >
      <span>View All</span>
      <ArrowRight size={14} aria-hidden />
    </Link>
  );
}

function Listings({ query, limit }: { query: "featured" | "mine"; limit: number }) {
  const listingsQuery = useQuery<Listing[]>({ queryKey: [listingPaths[query]] });
  const waiting = waitingFor("the listings", listingsQuery);
  if (waiting) return waiting;
  if (listingsQuery.data!.length === 0) {
    return (
      <Card className="glass-card">
        <CardContent className="p-8 text-center">
          <Search size={24} className="mx-auto mb-4" style={secondaryText} aria-hidden />
          <h3 className="font-medium mb-2" style={primaryText}>No listings yet</h3>
          <p className="text-sm mb-4" style={secondaryText}>Be the first to post a room in your area</p>
          <Link href="/add-listing" className="inline-block px-6 py-3 rounded-2xl font-semibold text-white bg-gradient-to-br from-purple-600 to-pink-600 btn-animated">
            <Plus className="w-4 h-4 mr-2 inline" aria-hidden />
            Post Listing
          </Link>
        </CardContent>
      </Card>
    );
  }
  return (
    <div className="space-y-4">
      {listingsQuery.data!.slice(0, limit).map((listing) => <RoommateListingCard key={listing.id} listing={listing} compact />)}
    </div>
  );
}

function NoHousehold({ wasRemoved }: { wasRemoved: boolean }) {
  const queryClient = useQueryClient();
  const mineQuery = useQuery<Listing[]>({ queryKey: [listingPaths.mine] });
  const hasListings = !!mineQuery.data?.length;
  const noticeMutation = useMutation({
    mutationFn: () => apiRequest("POST", "/api/user/clear-kicked-flag"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/user"] }),
  });

  return (
    <>
      {wasRemoved && (
        <Card className="glass-card">
          <CardContent className="p-6 flex items-start gap-3">
            <div className="w-10 h-10 shrink-0 rounded-xl bg-gradient-to-r from-orange-500 to-red-500 flex items-center justify-center shadow-lg">
              <AlertCircle size={20} className="text-white" aria-hidden />
            </div>
            <div>
              <h2 className="font-semibold mb-1" style={primaryText}>Removed from Household</h2>
              <p className="text-sm" style={secondaryText}>
                The admin removed you from your last household. You can join another one or look for a room below.
              </p>
              <button
                type="button"
                onClick={() => noticeMutation.mutate()}
                disabled={noticeMutation.isPending}
                className="min-h-11 -ml-3 px-3 text-sm font-semibold"
                style={{ color: "var(--primary)" }}
              >
                Got it
              </button>
            </div>
          </CardContent>
        </Card>
      )}

      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold" style={primaryText}>{hasListings ? "Your Listings" : "Featured Listings"}</h2>
          <ViewAll href="/roommates" what="listings" />
        </div>
        <Listings key={hasListings ? "mine" : "featured"} query={hasListings ? "mine" : "featured"} limit={hasListings ? 2 : 3} />
      </section>

      <div className="grid grid-cols-1 gap-4">
        {[
          { href: "/onboarding", Icon: HomeIcon, color: "from-emerald-400 to-cyan-500", title: "Create or Join Household", text: "Start managing shared living" },
          { href: "/add-listing", Icon: Plus, color: "from-purple-500 to-pink-500", title: "Post Your Listing", text: "Find roommates nearby" },
        ].map(({ href, Icon, color, title, text }) => (
          <Link key={href} href={href} className="block rounded-[20px]">
            <Card className="glass-card">
              <CardContent className="p-6 text-center">
                <Tile Icon={Icon} color={color} />
                <p className="text-lg font-semibold mb-2" style={primaryText}>{title}</p>
                <p className="text-sm" style={secondaryText}>{text}</p>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </>
  );
}

function Tile({ Icon, color }: { Icon: LucideIcon; color: string }) {
  return (
    <div className={`w-14 h-14 bg-gradient-to-br ${color} rounded-2xl flex items-center justify-center mx-auto mb-4`}>
      <Icon className="text-white" size={20} aria-hidden />
    </div>
  );
}

function Stat({ href, Icon, color, value, label }: { href: string; Icon: LucideIcon; color: string; value: ReactNode; label: string }) {
  return (
    <Link href={href} className="block rounded-[20px]">
      <Card className="glass-card h-full">
        <CardContent className="p-6 text-center">
          <Tile Icon={Icon} color={color} />
          <p className="text-2xl font-bold break-words" style={primaryText}>{value}</p>
          <p className="text-sm" style={secondaryText}>{label}</p>
        </CardContent>
      </Card>
    </Link>
  );
}

function Overview({ household }: { household: Sent<HouseholdDetails> }) {
  const { zone, today } = useHomeTime();
  const choresQuery = useQuery<Sent<ChoreDetails>[]>({ queryKey: ["/api/chores"] });
  const eventsQuery = useQuery<Sent<CalendarEventDetails>[]>({ queryKey: ["/api/calendar"] });
  const balanceQuery = useQuery<{ owedToYouCents: number; youOweCents: number }>({ queryKey: ["/api/balance"] });
  const waiting = waitingFor("your household", choresQuery, eventsQuery, balanceQuery);
  if (waiting) return waiting;

  const chores = choresQuery.data!;
  const open = chores
    .filter((chore) => chore.status !== "done")
    .sort((a, b) => (a.dueDate ? Date.parse(a.dueDate) : Infinity) - (b.dueDate ? Date.parse(b.dueDate) : Infinity));
  const dueNow = open.filter((chore) => chore.dueDate && dayOf(chore.dueDate, zone) <= today);
  const events = eventsDuring(eventsQuery.data!, today, 1, zone);

  const { owedToYouCents, youOweCents } = balanceQuery.data!;
  const net = owedToYouCents - youOweCents;
  const balanceLabel = net > 0 ? "Owed to you" : net < 0 ? "You owe" : owedToYouCents > 0 ? "Debts cancel out" : "All settled";

  const count = (number: number, word: string) => `${number} ${word}${number === 1 ? "" : "s"}`;
  const summary =
    events.length > 0 && dueNow.length > 0
      ? `You have ${count(events.length, "event")} today and ${count(dueNow.length, "chore")} due.`
      : events.length > 0
        ? `You have ${count(events.length, "event")} today.`
        : dueNow.length > 0
          ? `${count(dueNow.length, "chore")} ${dueNow.length === 1 ? "is" : "are"} due today or overdue.`
          : open.length > 0
            ? "Nothing is due today."
            : "You're all caught up.";

  return (
    <>
      <div className="grid grid-cols-2 gap-4">
        <Stat href="/chores" Icon={CheckSquare} color="from-green-400 to-green-600" value={open.length} label="Active chores" />
        <Stat href="/expenses" Icon={DollarSign} color="from-orange-400 to-orange-600" value={showMoney(Math.abs(net))} label={balanceLabel} />
        <Stat href="/calendar" Icon={Calendar} color="from-purple-400 to-purple-600" value={events.length} label="Today's events" />
        <Stat href="/messages" Icon={MessageCircle} color="from-blue-400 to-blue-600" value="Chat" label="With your household" />
      </div>

      <section>
        <h2 className="text-xl font-bold mb-4 flex items-center" style={primaryText}>
          <Target className="w-5 h-5 mr-2" aria-hidden />
          Today
        </h2>
        <Card className="glass-card">
          <CardContent className="p-4 space-y-4">
            <p className="rounded-xl p-4 text-sm" style={{ background: "var(--surface-overlay)", color: "var(--text-secondary)" }}>{summary}</p>
            <TodayList href="/calendar" Icon={Calendar} title="Today's Events" empty="No events today">
              {events.slice(0, 3).map((event) => (
                <TodayItem key={event.id + event.startDate} color={event.color ?? "#3B82F6"} title={event.title} text={eventTime(event, zone)} />
              ))}
            </TodayList>
            <TodayList href="/chores" Icon={CheckSquare} title="Next Chores" empty="No chores to do">
              {open.slice(0, 3).map((chore) => (
                <TodayItem
                  key={chore.id}
                  color="#10b981"
                  title={chore.title}
                  text={chore.dueDate ? `Due ${dueLabel(dayOf(chore.dueDate, zone), today).toLowerCase()}` : "No due date"}
                />
              ))}
            </TodayList>
          </CardContent>
        </Card>
      </section>

      <section>
        <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-xl font-bold flex items-center" style={primaryText}>
              <BarChart3 className="w-5 h-5 mr-2" aria-hidden />
              Dashboard
            </h2>
            <p className="text-sm mt-1" style={secondaryText}>How your household is doing</p>
          </div>
          <ViewAll href="/dashboard" what="numbers" />
        </div>
        {chores.length === 0 ? (
          <Card className="glass-card">
            <CardContent className="p-6 text-center">
              <h3 className="text-lg font-bold mb-2" style={primaryText}>No chores yet</h3>
              <p className="mb-6 text-sm" style={secondaryText}>Add chores and bills to see how things are going.</p>
              <div className="flex justify-center gap-4">
                <Link href="/add-chore" className="min-h-11 px-4 flex items-center rounded-xl bg-gradient-to-r from-emerald-700 to-cyan-700 text-white font-medium text-sm">
                  Add Chore
                </Link>
                <Link href="/add-expense" className="min-h-11 px-4 flex items-center rounded-xl bg-gradient-to-r from-purple-600 to-violet-600 text-white font-medium text-sm">
                  Add Expense
                </Link>
              </div>
            </CardContent>
          </Card>
        ) : (
          <ChoreNumbers chores={chores} members={household.members} />
        )}
      </section>

      <section className="pt-8 border-t" style={{ borderColor: "var(--border-strong)" }}>
        <div className="flex items-center justify-between gap-3 mb-6">
          <div>
            <h2 className="font-semibold text-[22px]" style={primaryText}>Find Roommates</h2>
            <p className="text-sm" style={secondaryText}>Rooms people have posted</p>
          </div>
          <ViewAll href="/roommates" what="listings" />
        </div>
        <Listings query="featured" limit={3} />
      </section>
    </>
  );
}

function TodayList({ href, Icon, title, empty, children }: { href: string; Icon: LucideIcon; title: string; empty: string; children: ReactNode[] }) {
  return (
    <Link href={href} className="focus-inset block rounded-xl p-4" style={{ background: "var(--surface-secondary)" }}>
      <h3 className="font-semibold mb-3 flex items-center" style={primaryText}>
        <Icon className="w-4 h-4 mr-2" aria-hidden />
        {title}
      </h3>
      {children.length > 0 ? <div className="space-y-2">{children}</div> : <p className="text-sm" style={secondaryText}>{empty}</p>}
    </Link>
  );
}

function TodayItem({ color, title, text }: { color: string; title: string; text: string }) {
  return (
    <div className="flex items-center space-x-3">
      <div className="w-3 h-3 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      <div className="min-w-0">
        <p className="text-sm font-medium truncate" style={primaryText}>{title}</p>
        <p className="text-xs" style={secondaryText}>{text}</p>
      </div>
    </div>
  );
}

function ChoreNumbers({ chores, members }: { chores: Sent<ChoreDetails>[]; members: Sent<HouseholdDetails>["members"] }) {
  const doneShare = (list: typeof chores) => {
    const done = list.filter((chore) => chore.status === "done").length;
    return { done, total: list.length, percent: list.length ? Math.round((done / list.length) * 100) : 0 };
  };
  const everyone = doneShare(chores);
  const { zone, today } = useHomeTime();
  const lastWeek = chores.filter((chore) => chore.completedAt && daysBetween(dayOf(chore.completedAt, zone), today) < 7).length;
  const people = members.map((member) => ({ ...member, ...doneShare(chores.filter((chore) => chore.assignedTo === member.userId)) }));
  const top = [...people].sort((a, b) => b.percent - a.percent || b.done - a.done)[0];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4">
        <Card className="glass-card">
          <CardContent className="p-5">
            <TrendingUp className="w-10 h-10 p-2.5 mb-4 rounded-xl text-white bg-gradient-to-br from-emerald-400 to-emerald-600" aria-hidden />
            <p className="text-3xl font-bold mb-1" style={primaryText}>{everyone.percent}%</p>
            <p className="text-sm" style={secondaryText}>Chores done</p>
            <p className="mt-3 pt-3 border-t text-xs" style={{ ...secondaryText, borderColor: "var(--border-strong)" }}>{lastWeek} in the last 7 days</p>
          </CardContent>
        </Card>
        <Card className="glass-card">
          <CardContent className="p-5">
            <Award className="w-10 h-10 p-2.5 mb-4 rounded-xl text-white bg-gradient-to-br from-blue-400 to-blue-600" aria-hidden />
            <p className="text-xl font-bold mb-1 truncate" style={primaryText}>{top.done > 0 ? top.user.firstName : "Nobody yet"}</p>
            <p className="text-sm" style={secondaryText}>Top Performer</p>
            <p className="mt-3 pt-3 border-t text-xs" style={{ ...secondaryText, borderColor: "var(--border-strong)" }}>{top.done} of {top.total} chores</p>
          </CardContent>
        </Card>
      </div>

      <Card className="glass-card">
        <CardContent className="p-6">
          <h3 className="font-semibold mb-4 flex items-center" style={primaryText}>
            <Users className="w-4 h-4 mr-2" aria-hidden />
            Chores by person
          </h3>
          <ul className="space-y-3">
            {people.map((person) => (
              <li key={person.userId} className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center space-x-3 min-w-0">
                    <QuickAvatar user={person.user} size="sm" />
                    <div className="min-w-0">
                      <p className="font-medium truncate" style={primaryText}>{formatShortName(person.user.firstName, null, person.user.email)}</p>
                      <p className="text-xs" style={secondaryText}>{person.done} of {person.total} done</p>
                    </div>
                  </div>
                  <span className="text-sm font-medium" style={primaryText}>{person.percent}%</span>
                </div>
                <div className="h-2 rounded-full overflow-hidden" style={{ background: "var(--surface-secondary)" }}>
                  <div className="h-full bg-gradient-to-r from-blue-400 to-cyan-500" style={{ width: `${person.percent}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
