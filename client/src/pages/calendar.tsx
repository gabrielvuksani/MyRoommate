import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Link } from "wouter";
import type { CalendarEventDetails, Sent } from "@shared/schema";
import { addDays, daysBetween } from "@shared/dates";
import { useHomeTime, useHousehold } from "@/hooks/use-household";
import { eventsDuring, writeDay } from "@/lib/dates";
import { Fleeting } from "@/lib/focus";
import { refresh } from "@/lib/live";
import { apiRequest } from "@/lib/queryClient";
import CalendarEventCard from "@/components/calendar-event-card";
import { waitingFor } from "@/components/load-state";
import { Card, CardContent } from "@/components/ui/card";

const monthButton = "w-11 h-11 rounded-full flex items-center justify-center btn-animated";

export default function Calendar() {
  const { zone, today } = useHomeTime();
  const [selected, setSelected] = useState(today);
  const month = `${selected.slice(0, 7)}-01`; // always the first of a month
  const [headerScrolled, setHeaderScrolled] = useState(false);

  useEffect(() => {
    window.scrollTo(0, 0);
    const handleScroll = () => setHeaderScrolled(window.scrollY > 20);
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const eventsQuery = useQuery<Sent<CalendarEventDetails>[]>({ queryKey: ["/api/calendar"] });
  const members = useHousehold().data?.members ?? [];
  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/calendar-events/${id}`),
    onSuccess: () => refresh("events"),
  });

  const eventsOn = (day: string) => eventsDuring(eventsQuery.data ?? [], day, 1, zone);
  const nextMonth = `${addDays(month, 31).slice(0, 7)}-01`;
  const lastMonth = `${addDays(month, -1).slice(0, 7)}-01`;
  /** A day in that month comes along, so what is below and the add button are never about another one. */
  const showMonth = (first: string) => setSelected(first.slice(0, 7) === today.slice(0, 7) ? today : first);
  const days = Array.from({ length: daysBetween(month, nextMonth) }, (_, index) => addDays(month, index));
  const longDay = (day: string) => writeDay(day, { weekday: "long", month: "long", day: "numeric" });

  const selectedEvents = eventsOn(selected);
  const addPath = `/add-event?date=${selected}`;

  return (
    <div className="page-container page-transition">
      <div className={`floating-header ${headerScrolled ? "scrolled" : ""}`}>
        <div className="page-header">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="page-title">Calendar</h1>
              <p className="page-subtitle">Your household schedule</p>
            </div>
            <Link
              href={addPath}
              aria-label="Add event"
              className="w-12 h-12 bg-gradient-to-br from-blue-500 to-blue-600 rounded-2xl flex items-center justify-center shadow-lg btn-animated"
            >
              <Plus size={24} className="text-white" aria-hidden />
            </Link>
          </div>
        </div>
      </div>

      <div className="content-with-header px-6 space-y-6">
        {waitingFor("your calendar", eventsQuery) ?? (
          <>
            <Card className="glass-card">
              <CardContent className="py-6 px-2">
                <div className="flex items-center justify-between mb-4 px-1">
                  <button type="button" onClick={() => showMonth(lastMonth)} aria-label="Previous month" className={monthButton}>
                    <ChevronLeft size={20} style={{ color: "var(--text-secondary)" }} aria-hidden />
                  </button>
                  <h2 aria-live="polite" className="text-2xl font-bold" style={{ color: "var(--text-primary)" }}>
                    {writeDay(month, { month: "long", year: "numeric" })}
                  </h2>
                  <button type="button" onClick={() => showMonth(nextMonth)} aria-label="Next month" className={monthButton}>
                    <ChevronRight size={20} style={{ color: "var(--text-secondary)" }} aria-hidden />
                  </button>
                </div>

                <div aria-hidden className="grid grid-cols-7 gap-1">
                  {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((name) => (
                    <div key={name} className="text-center text-sm font-bold py-3" style={{ color: "var(--text-secondary)" }}>{name}</div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1 pt-3">
                  {days.map((day) => {
                    const count = eventsOn(day).length;
                    const chosen = day === selected;
                    const isToday = day === today;
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => setSelected(day)}
                        aria-label={`${longDay(day)}${count ? `, ${count} ${count === 1 ? "event" : "events"}` : ""}`}
                        aria-pressed={chosen}
                        aria-current={isToday ? "date" : undefined}
                        className="h-12 rounded-xl text-sm relative"
                        style={{
                          gridColumnStart: day === month ? new Date(day).getUTCDay() + 1 : undefined,
                          background: chosen
                            ? "var(--primary-fill)"
                            : isToday
                              ? "rgba(59, 130, 246, 0.1)"
                              : count
                                ? "var(--surface-secondary)"
                                : "transparent",
                          color: chosen ? "#ffffff" : isToday ? "var(--primary)" : count ? "var(--text-primary)" : "var(--text-secondary)",
                          border: `1px solid ${isToday ? "var(--primary)" : "transparent"}`,
                          fontWeight: chosen || isToday ? 600 : 500,
                        }}
                      >
                        {Number(day.slice(8))}
                        {count > 0 && !chosen && (
                          <span className="absolute top-1 right-1 w-2 h-2 rounded-full" style={{ background: "var(--primary)" }} />
                        )}
                      </button>
                    );
                  })}
                </div>
              </CardContent>
            </Card>

            <Card className="glass-card">
              <CardContent className="p-6">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <h2 className="text-xl font-bold" style={{ color: "var(--text-primary)" }}>
                    {selected === today ? "Today" : writeDay(selected, { weekday: "long", month: "short", day: "numeric" })}
                  </h2>
                  {selectedEvents.length > 0 && (
                    <Fleeting
                      as={Link}
                      href={addPath}
                      className="shrink-0 min-h-11 px-4 flex items-center rounded-xl font-semibold text-white btn-animated"
                      style={{ background: "var(--primary-fill)" }}
                    >
                      Add Event
                    </Fleeting>
                  )}
                </div>

                {selectedEvents.length === 0 ? (
                  <Fleeting className="text-center py-8">
                    <CalendarIcon size={28} className="mx-auto mb-4" style={{ color: "var(--text-secondary)" }} aria-hidden />
                    <h3 className="text-lg font-semibold mb-2" style={{ color: "var(--text-primary)" }}>No events scheduled</h3>
                    <p className="mb-6" style={{ color: "var(--text-secondary)" }}>This day is completely free</p>
                    <Link
                      href={addPath}
                      className="inline-block px-6 py-3 rounded-xl font-semibold text-white btn-animated"
                      style={{ background: "var(--primary-fill)" }}
                    >
                      Create an Event
                    </Link>
                  </Fleeting>
                ) : (
                  <div className="space-y-4">
                    {selectedEvents.map((event) => (
                      <CalendarEventCard key={event.id + event.startDate} event={event} members={members} onDelete={deleteMutation.mutate} />
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
