import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, Calendar, CheckCircle, DollarSign, MessageCircle, Plus, Star, Users, Zap, type LucideIcon } from "lucide-react";
import { Link } from "wouter";
import { dayOf } from "@shared/dates";
import { showMoney, toCents } from "@shared/money";
import type { CalendarEventDetails, ChoreDetails, ExpenseDetails, HouseholdDetails, Sent } from "@shared/schema";
import { useHomeTime, useHousehold } from "@/hooks/use-household";
import { doneBy } from "@/lib/chores";
import { eventsDuring, inSentence, pastLabel, within, type Period } from "@/lib/dates";
import { formatShortName } from "@/lib/nameUtils";
import { spentBy } from "@/lib/numbers";
import { Amount } from "@/components/amount";
import BackButton from "@/components/back-button";
import { waitingFor } from "@/components/load-state";
import { QuickAvatar } from "@/components/ProfileAvatar";
import { SegmentedTabs } from "@/components/segmented-tabs";
import { Card, CardContent } from "@/components/ui/card";

const primaryText = { color: "var(--text-primary)" };
const secondaryText = { color: "var(--text-secondary)" };

export default function Dashboard() {
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const household = useHousehold().data!;
  const choresQuery = useQuery<Sent<ChoreDetails>[]>({ queryKey: ["/api/chores"] });
  const expensesQuery = useQuery<Sent<ExpenseDetails>[]>({ queryKey: ["/api/expenses"] });
  const eventsQuery = useQuery<Sent<CalendarEventDetails>[]>({ queryKey: ["/api/calendar"] });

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
          <div className="flex items-center space-x-4">
            <BackButton to="/" />
            <div className="min-w-0">
              <h1 className="page-title">Dashboard</h1>
              <p className="page-subtitle truncate">{household.name}</p>
            </div>
          </div>
        </div>
      </div>
      <div className="content-with-header px-6 space-y-6">
        {waitingFor("your numbers", choresQuery, expensesQuery, eventsQuery) ?? (
          <Numbers household={household} chores={choresQuery.data!} expenses={expensesQuery.data!} events={eventsQuery.data!} />
        )}
      </div>
    </div>
  );
}

interface NumbersProps {
  household: Sent<HouseholdDetails>;
  chores: Sent<ChoreDetails>[];
  expenses: Sent<ExpenseDetails>[];
  events: Sent<CalendarEventDetails>[];
}

function Numbers({ household, chores, expenses, events }: NumbersProps) {
  const [period, setPeriod] = useState<Period>("week");
  const { zone, today } = useHomeTime();

  const done = chores.filter((chore) => chore.completedAt && within(period, dayOf(chore.completedAt, zone), today));
  const open = chores.filter((chore) => chore.status !== "done");
  const bills = expenses.filter((expense) => within(period, expense.date, today));
  const comingUp = eventsDuring(events, today, 7, zone);

  const spent = spentBy(bills);
  const people = household.members.map((member) => ({
    ...member,
    choresDone: doneBy(done, member.userId).length,
    paidCents: spent.get(member.userId) ?? 0,
  }));
  const top = [...people].sort((a, b) => b.choresDone - a.choresDone)[0];

  const activity = [
    ...done.map((chore) => ({
      id: chore.id,
      title: chore.title,
      who: chore.completedByUser?.firstName ?? "Someone",
      day: dayOf(chore.completedAt!, zone),
      at: chore.completedAt!,
      Icon: CheckCircle,
      color: "from-emerald-400 to-emerald-600",
    })),
    ...bills.filter((expense) => expense.date <= today).map((expense) => ({
      id: expense.id,
      title: `${showMoney(toCents(expense.amount))} - ${expense.title}`,
      who: expense.paidByUser.firstName ?? "Someone",
      day: expense.date,
      at: `${expense.date}T12:00Z`,
      Icon: DollarSign,
      color: "from-blue-400 to-blue-600",
    })),
  ]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 8);

  return (
    <>
      <SegmentedTabs
        label="Period"
        value={period}
        onChange={setPeriod}
        tabs={[
          { value: "week", label: "This Week" },
          { value: "month", label: "This Month" },
          { value: "all", label: "All Time" },
        ]}
      />

      <div className="grid grid-cols-2 gap-4">
        <Metric href="/chores" Icon={CheckCircle} color="from-emerald-400 to-emerald-600" label="Chores done" value={done.length} detail={`${open.length} still open`} />
        <Metric
          href="/expenses"
          Icon={DollarSign}
          color="from-blue-400 to-blue-600"
          label="Total spending"
          value={<Amount cents={[...spent.values()].reduce((sum, cents) => sum + cents, 0)} size={1.25} />}
          detail={`${bills.length} ${bills.length === 1 ? "bill" : "bills"}`}
        />
        <div className="col-span-2">
          <Metric href="/calendar" Icon={Calendar} color="from-orange-400 to-orange-600" label="Upcoming events" value={comingUp.length} detail="Next 7 days" />
        </div>
      </div>

      <Section Icon={Users} title="Household Members">
        <ul className="space-y-4">
          {people.map((person) => (
            <li key={person.userId} className="p-4 rounded-2xl" style={{ background: "var(--surface-secondary)" }}>
              <div className="flex items-center space-x-3 mb-3">
                <QuickAvatar user={person.user} size="md" />
                <div className="min-w-0">
                  <h3 className="font-semibold truncate" style={primaryText}>{formatShortName(person.user.firstName, person.user.email)}</h3>
                  <p className="text-xs" style={secondaryText}>{person.role === "admin" ? "Admin" : "Member"}</p>
                </div>
              </div>
              <dl className="grid grid-cols-2 gap-3 text-center">
                <div>
                  <dd className="text-lg font-bold" style={primaryText}>{person.choresDone}</dd>
                  <dt className="text-xs" style={secondaryText}>Chores done</dt>
                </div>
                <div>
                  <dd><Amount cents={person.paidCents} size={1.125} color="var(--positive)" /></dd>
                  <dt className="text-xs" style={secondaryText}>Paid for bills</dt>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      </Section>

      <Section Icon={Activity} title="Recent Activity">
        {activity.length === 0 ? (
          <p className="py-4 text-center" style={secondaryText}>Nothing in this period</p>
        ) : (
          <ul className="space-y-3">
            {activity.map(({ id, title, who, day, Icon, color }) => (
              <li key={id} className="flex items-start space-x-3">
                <div className={`w-8 h-8 bg-gradient-to-br ${color} rounded-xl flex items-center justify-center flex-shrink-0`}>
                  <Icon className="w-4 h-4 text-white" aria-hidden />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-sm truncate" style={primaryText}>{title}</p>
                  <p className="text-xs" style={secondaryText}>{who}, {inSentence(pastLabel(day, today))}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {top.choresDone > 0 && (
        <Section Icon={Star} title="Top Performer">
          <div className="flex items-center space-x-4 p-4 rounded-2xl" style={{ background: "var(--surface-secondary)" }}>
            <QuickAvatar user={top.user} size="lg" />
            <div className="min-w-0">
              <h3 className="font-semibold truncate" style={primaryText}>{formatShortName(top.user.firstName, top.user.email)}</h3>
              <p className="text-sm" style={secondaryText}>
                {top.choresDone} {top.choresDone === 1 ? "chore" : "chores"} done {period === "all" ? "so far" : `this ${period}`}
              </p>
            </div>
          </div>
        </Section>
      )}

      <Section Icon={Zap} title="Quick Actions">
        <div className="grid grid-cols-2 gap-4">
          {[
            { href: "/add-expense", Icon: Plus, color: "from-blue-400 to-blue-600", title: "Add Expense", text: "Split a new bill" },
            { href: "/add-chore", Icon: CheckCircle, color: "from-emerald-400 to-emerald-600", title: "Create Task", text: "Assign a new chore" },
            { href: "/add-event", Icon: Calendar, color: "from-purple-400 to-purple-600", title: "Add Event", text: "Schedule something new" },
            { href: "/messages", Icon: MessageCircle, color: "from-orange-400 to-orange-600", title: "Send Message", text: "Chat with household" },
          ].map(({ href, Icon, color, title, text }) => (
            <Link key={href} href={href} className="p-4 rounded-2xl" style={{ background: "var(--surface-secondary)" }}>
              <div className={`w-10 h-10 bg-gradient-to-br ${color} rounded-xl flex items-center justify-center mb-3`}>
                <Icon className="w-5 h-5 text-white" aria-hidden />
              </div>
              <h3 className="font-semibold mb-1" style={primaryText}>{title}</h3>
              <p className="text-xs" style={secondaryText}>{text}</p>
            </Link>
          ))}
        </div>
      </Section>
    </>
  );
}

function Metric({ href, Icon, color, label, value, detail }: { href: string; Icon: LucideIcon; color: string; label: string; value: ReactNode; detail: string }) {
  return (
    <Link href={href} className="block h-full rounded-[20px]">
      <Card className="glass-card h-full">
        {/* A little tighter on the narrowest phones, where a long word would push the icon to the edge. */}
        <CardContent className="p-5 [@media(max-width:359px)]:p-4">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-medium" style={secondaryText}>{label}</p>
            <div className={`w-10 h-10 [@media(max-width:359px)]:w-8 [@media(max-width:359px)]:h-8 shrink-0 bg-gradient-to-br ${color} rounded-xl flex items-center justify-center`}>
              <Icon className="w-5 h-5 text-white" aria-hidden />
            </div>
          </div>
          <p className="text-xl font-bold mt-1 break-words" style={primaryText}>{value}</p>
          <p className="text-xs mt-1" style={secondaryText}>{detail}</p>
        </CardContent>
      </Card>
    </Link>
  );
}

function Section({ Icon, title, children }: { Icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <Card className="glass-card">
      <CardContent className="p-6">
        <h2 className="text-xl font-semibold flex items-center space-x-2 mb-4" style={primaryText}>
          <Icon className="w-5 h-5" style={{ color: "var(--primary)" }} aria-hidden />
          <span>{title}</span>
        </h2>
        {children}
      </CardContent>
    </Card>
  );
}
