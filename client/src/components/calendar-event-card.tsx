import { useId, useState, type ReactNode } from "react";
import { Bell, ChevronDown, Clock, MapPin, Repeat, Trash2, Users } from "lucide-react";
import type { CalendarEventDetails, HouseholdDetails, Sent } from "@shared/schema";
import { reminderName } from "@shared/dates";
import { useHomeTime, useNames } from "@/hooks/use-household";
import { Card, CardContent } from "@/components/ui/card";
import { eventColor, eventType } from "@/lib/categories";
import { eventTime, repeatText } from "@/lib/dates";
import { Fleeting } from "@/lib/focus";
import { Confirm } from "./confirm";
import { QuickAvatar } from "./ProfileAvatar";

interface CalendarEventCardProps {
  event: Sent<CalendarEventDetails>;
  members: Sent<HouseholdDetails>["members"];
  onDelete: (id: string) => void;
}

export default function CalendarEventCard({ event, members, onDelete }: CalendarEventCardProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const detailsId = useId();
  const kind = eventType(event.type);
  const color = eventColor(event);
  const { zone } = useHomeTime();
  const nameOf = useNames();
  const guests = event.attendees ?? [];

  return (
    <Fleeting
      as={Card}
      className="glass-card relative overflow-hidden animate-fade-in"
      style={isExpanded ? { borderColor: "var(--primary)" } : undefined}
    >
      <div className="absolute top-0 left-0 w-1 h-full" style={{ background: color }} />
      <CardContent className="p-0">
        <h3>
          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            aria-expanded={isExpanded}
            aria-controls={detailsId}
            className="focus-inset w-full p-4 pl-5 flex items-start justify-between gap-3 text-left rounded-[20px]"
          >
            <span className="flex items-start gap-3 flex-1 min-w-0">
              <span className="p-2 rounded-xl flex-shrink-0" style={{ background: `${color}1f`, color }}>
                <kind.Icon size={20} aria-hidden />
              </span>
              <span className="flex-1 min-w-0 text-xs text-gray-600 dark:text-gray-400">
                <span className="block text-sm font-semibold break-words text-gray-900 dark:text-white mb-0.5">{event.title}</span>
                <span className="flex items-center gap-1.5 font-medium">
                  <Clock size={12} className="shrink-0" aria-hidden />
                  {eventTime(event, zone)}
                </span>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5">
                  <span>{kind.label}</span>
                  {event.location && (
                    <span className="flex items-center gap-1 min-w-0">
                      <MapPin size={12} className="shrink-0" aria-hidden />
                      <span className="truncate max-w-[120px]">{event.location}</span>
                    </span>
                  )}
                  {guests.length > 0 && (
                    <span className="flex items-center gap-1">
                      <Users size={12} aria-hidden />
                      {guests.length} {guests.length === 1 ? "person" : "people"}
                    </span>
                  )}
                  {event.repeats && (
                    <span className="flex items-center gap-1 text-blue-700 dark:text-blue-300">
                      <Repeat size={12} aria-hidden />
                      {repeatText(event.repeats)}
                    </span>
                  )}
                </span>
              </span>
            </span>
            <ChevronDown size={20} aria-hidden className={`shrink-0 text-gray-400 transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}`} />
          </button>
        </h3>

        {isExpanded && (
          <div id={detailsId} className="mx-5 mb-4 pt-3 space-y-3 border-t border-gray-200 dark:border-gray-700/50 animate-fade-in">
            {event.location?.trim() && <Section title="Location">{event.location}</Section>}
            {event.description?.trim() && <Section title="Description">{event.description}</Section>}
            {event.notes?.trim() && <Section title="Notes">{event.notes}</Section>}
            {guests.length > 0 && (
              <Section title={`Attendees (${guests.length})`}>
                <span className="flex flex-wrap gap-2 mt-1">
                  {guests.map((id) => {
                    const user = members.find((member) => member.userId === id)?.user;
                    return (
                      <span key={id} className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs bg-gray-100 dark:bg-gray-800/50">
                        <QuickAvatar user={user} size="sm" />
                        {user ? nameOf(id) : "Moved out"}
                      </span>
                    );
                  })}
                </span>
              </Section>
            )}
            {event.reminder && (
              <Section title="Reminder">
                <span className="flex items-center gap-1">
                  <Bell size={12} aria-hidden />
                  {reminderName(event.reminder)}
                </span>
              </Section>
            )}
            <div className="flex justify-end pt-2 border-t border-gray-200 dark:border-gray-700/50">
              <Confirm
                trigger={
                  <button
                    type="button"
                    aria-label={`Delete ${event.title}`}
                    className="h-11 w-11 flex items-center justify-center rounded-lg"
                    style={{ color: "var(--negative)" }}
                  >
                    <Trash2 size={18} aria-hidden />
                  </button>
                }
                title={event.repeats ? `Delete every “${event.title}”?` : `Delete “${event.title}”?`}
                description={
                  event.repeats
                    ? "It repeats, and this deletes the whole series for everyone, past and coming."
                    : "It goes away for everyone in the household."
                }
                action={event.repeats ? "Delete all" : "Delete event"}
                onConfirm={() => onDelete(event.id)}
              />
            </div>
          </div>
        )}
      </CardContent>
    </Fleeting>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h4 className="text-xs font-medium text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1">{title}</h4>
      <div className="text-sm break-words whitespace-pre-wrap text-gray-700 dark:text-gray-300">{children}</div>
    </div>
  );
}
