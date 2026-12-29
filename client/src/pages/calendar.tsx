import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Link } from "wouter";
import type { CalendarEventDetails, Sent } from "@shared/schema";
import { useHousehold } from "@/hooks/use-household";
import { forInput, happensOn } from "@/lib/dates";
import { refresh } from "@/lib/live";
import { apiRequest } from "@/lib/queryClient";
import CalendarEventCard from "@/components/calendar-event-card";
import { waitingFor } from "@/components/load-state";
import { Card, CardContent } from "@/components/ui/card";

const monthButton = "w-11 h-11 rounded-full flex items-center justify-center btn-animated";

export default function Calendar() {
  const today = new Date();
  const [selected, setSelected] = useState(today);
  // Always the first of a month, so stepping from the 31st never skips one.
  const [month, setMonth] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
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

  const eventsOn = (day: Date) => (eventsQuery.data ?? []).filter((event) => happensOn(event, day));
  const step = (months: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + months, 1));
  const days = Array.from(
    { length: new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate() },
    (_, index) => new Date(month.getFullYear(), month.getMonth(), index + 1),
  );
  const isToday = (day: Date) => day.toDateString() === today.toDateString();
  const isSelected = (day: Date) => day.toDateString() === selected.toDateString();
  const longDay = (day: Date) => day.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });

  const selectedEvents = eventsOn(selected);
  const addPath = `/add-event?date=${forInput(selected)}`;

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
                  <button type="button" onClick={() => step(-1)} aria-label="Previous month" className={monthButton}>
                    <ChevronLeft size={20} style={{ color: "var(--text-secondary)" }} aria-hidden />
                  </button>
                  <h2 aria-live="polite" className="text-2xl font-bold" style={{ color: "var(--text-primary)" }}>
                    {month.toLocaleDateString("en-US", { month: "long", year: "numeric" })}
                  </h2>
                  <button type="button" onClick={() => step(1)} aria-label="Next month" className={monthButton}>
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
                    const chosen = isSelected(day);
                    return (
                      <button
                        key={day.getDate()}
                        type="button"
                        onClick={() => setSelected(day)}
                        aria-label={`${longDay(day)}${count ? `, ${count} ${count === 1 ? "event" : "events"}` : ""}`}
                        aria-pressed={chosen}
                        aria-current={isToday(day) ? "date" : undefined}
                        className="h-12 rounded-xl text-sm relative"
                        style={{
                          gridColumnStart: day.getDate() === 1 ? day.getDay() + 1 : undefined,
                          background: chosen
                            ? "var(--primary-fill)"
                            : isToday(day)
                              ? "rgba(59, 130, 246, 0.1)"
                              : count
                                ? "var(--surface-secondary)"
                                : "transparent",
                          color: chosen ? "#ffffff" : isToday(day) ? "var(--primary)" : count ? "var(--text-primary)" : "var(--text-secondary)",
                          border: `1px solid ${isToday(day) ? "var(--primary)" : "transparent"}`,
                          fontWeight: chosen || isToday(day) ? 600 : 500,
                        }}
                      >
                        {day.getDate()}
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
                    {isToday(selected) ? "Today" : selected.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}
                  </h2>
                  {selectedEvents.length > 0 && (
                    <Link
                      href={addPath}
                      className="shrink-0 min-h-11 px-4 flex items-center rounded-xl font-semibold text-white btn-animated"
                      style={{ background: "var(--primary-fill)" }}
                    >
                      Add Event
                    </Link>
                  )}
                </div>

                {selectedEvents.length === 0 ? (
                  <div className="text-center py-8">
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
                  </div>
                ) : (
                  <div className="space-y-4">
                    {selectedEvents.map((event) => (
                      <CalendarEventCard key={event.id} event={event} members={members} onDelete={deleteMutation.mutate} />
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
