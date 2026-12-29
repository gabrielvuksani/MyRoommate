import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Bell, Calendar, Clock, FileText, MapPin, Users } from "lucide-react";
import { useLocation, useSearch } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useHousehold } from "@/hooks/use-household";
import { eventTypes } from "@/lib/categories";
import { addMinutes, dayFromParam, forInput, localMoment, minutesBetween, type WallTime } from "@/lib/dates";
import { refresh } from "@/lib/live";
import { formatShortName } from "@/lib/nameUtils";
import { apiRequest } from "@/lib/queryClient";
import BackButton from "@/components/back-button";
import { Choice } from "@/components/choice";
import { Field, focusFirstProblem, inputClass } from "@/components/field";
import { FormSection } from "@/components/form-section";
import { SubmitBar } from "@/components/submit-bar";
import { Switch } from "@/components/ui/switch";

const recurrences: [string, string][] = [
  ["none", "Does not repeat"], ["daily", "Daily"], ["weekly", "Weekly"], ["biweekly", "Every 2 weeks"],
  ["monthly", "Monthly"], ["yearly", "Yearly"],
];
const reminders: [string, string][] = [
  ["none", "No reminder"], ["5min", "5 minutes before"], ["15min", "15 minutes before"], ["30min", "30 minutes before"],
  ["1hour", "1 hour before"], ["2hours", "2 hours before"], ["1day", "1 day before"], ["1week", "1 week before"],
];
const colors = {
  "#3B82F6": "Blue", "#10B981": "Green", "#F59E0B": "Amber", "#EF4444": "Red", "#EC4899": "Pink",
  "#8B5CF6": "Purple", "#6366F1": "Indigo", "#14B8A6": "Teal", "#F97316": "Orange", "#6B7280": "Gray",
};
const DAY = 24 * 60;
const longText ="w-full min-h-[100px] p-4 rounded-xl resize-none text-base";

export function AddEvent() {
  const [, setLocation] = useLocation();
  const chosenDay = dayFromParam(new URLSearchParams(useSearch()).get("date")) ?? new Date();
  const user = useAuth().user!;
  const members = useHousehold().data?.members ?? [];
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const [triedToSave, setTriedToSave] = useState(false);

  const [start, setStart] = useState<WallTime>({ date: forInput(chosenDay), time: new Date().toTimeString().slice(0, 5) });
  const [end, setEnd] = useState<WallTime>(() => addMinutes(start, 60)!);
  const [length, setLength] = useState(60);
  const [event, setEvent] = useState({
    title: "",
    description: "",
    allDay: false,
    location: "",
    type: "meeting",
    attendees: [user.id],
    recurrence: "none",
    reminder: "15min",
    color: "#3B82F6",
    notes: "",
  });
  const update = (changes: Partial<typeof event>) => setEvent((current) => ({ ...current, ...changes }));

  useEffect(() => {
    window.scrollTo(0, 0);
    const handleScroll = () => setHeaderScrolled(window.scrollY > 10);
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // The end follows the start, so the event keeps its length. All-day events count in whole days.
  const changeStart = (changes: Partial<WallTime>) => {
    const next = { ...start, ...changes };
    setStart(next);
    if (end.date) setEnd(addMinutes(event.allDay ? { ...next, time: "00:00" } : next, length) ?? end);
  };
  const changeEnd = (changes: Partial<WallTime>) => {
    const next = { ...end, ...changes };
    setEnd(next);
    const minutes = event.allDay
      ? minutesBetween({ ...start, time: "00:00" }, { ...next, time: "00:00" })
      : minutesBetween(start, next);
    if (minutes !== null && minutes >= 0) setLength(minutes);
  };
  const changeAllDay = (allDay: boolean) => {
    const minutes = allDay ? Math.floor(length / DAY) * DAY : Math.max(length, 60);
    update({ allDay });
    setLength(minutes);
    if (end.date) setEnd(addMinutes(allDay ? { ...start, time: "00:00" } : start, minutes) ?? end);
  };

  const hasEnd = end.date !== "";
  const startMissing = !start.date || (!event.allDay && !start.time);
  const endTimeMissing = hasEnd && !event.allDay && !end.time;
  const endsEarly = event.allDay ? hasEnd && end.date < start.date : (minutesBetween(start, end) ?? 0) < 0;

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest("POST", "/api/calendar", {
        title: event.title,
        description: event.description.trim(),
        startDate: localMoment(start.date, event.allDay ? "00:00" : start.time),
        endDate: hasEnd ? localMoment(end.date, event.allDay ? "23:59" : end.time) : null,
        type: event.type,
        allDay: event.allDay,
        location: event.location.trim(),
        isRecurring: event.recurrence !== "none",
        recurrencePattern: event.recurrence === "none" ? null : event.recurrence,
        reminder: event.reminder,
        color: event.color,
        attendees: event.attendees,
        notes: event.notes.trim(),
      }),
    onSuccess: () => {
      refresh("events");
      setLocation("/calendar");
    },
  });
  const save = () => {
    setTriedToSave(true);
    if (event.title.trim() && !startMissing && !endTimeMissing && !endsEarly) createMutation.mutate();
    else focusFirstProblem();
  };

  return (
    <div className="page-container page-transition">
      <div className={`floating-header ${headerScrolled ? "scrolled" : ""}`}>
        <div className="page-header">
          <div className="flex items-center space-x-3">
            <BackButton to="/calendar" />
            <div>
              <h1 className="page-title">Create Event</h1>
              <p className="page-subtitle">Add a new calendar event</p>
            </div>
          </div>
        </div>
      </div>

      <div className="content-with-header px-6 space-y-6 pb-32">
        <FormSection Icon={Calendar} color="from-blue-500 to-blue-600" title="Event Details" text="What's happening?">
          <Field label="Event title" hideLabel error={triedToSave && !event.title.trim() && "Give the event a name"}>
            {(field) => (
              <input
                {...field}
                placeholder="Event title"
                maxLength={255}
                value={event.title}
                onChange={(e) => update({ title: e.target.value })}
                className={`${inputClass} text-lg font-medium`}
              />
            )}
          </Field>
          <Field label="Description" hideLabel>
            {(field) => (
              <textarea {...field} placeholder="Add description (optional)" value={event.description} onChange={(e) => update({ description: e.target.value })} className={longText} />
            )}
          </Field>
          <Choice
            label="Type"
            hideLabel
            value={event.type}
            onChange={(type) => update({ type, color: eventTypes.find((t) => t.value === type)?.color.toUpperCase() ?? event.color })}
            options={eventTypes.map((t) => [t.value, t.label])}
          />
        </FormSection>

        <FormSection Icon={Clock} color="from-blue-500 to-cyan-500" title="Date & Time" text="When is the event?">
          <label
            className="flex items-center gap-3 p-3 rounded-xl cursor-pointer text-sm font-medium"
            style={{ background: "var(--surface-secondary)", border: "1px solid var(--border)" }}
          >
            <Switch checked={event.allDay} onCheckedChange={changeAllDay} />
            All-day event
          </label>
          <Field label="Start Date" error={triedToSave && !start.date && "Choose a date"}>
            {(field) => <input {...field} type="date" value={start.date} onChange={(e) => changeStart({ date: e.target.value })} className={inputClass} />}
          </Field>
          {!event.allDay && (
            <Field label="Start Time" error={triedToSave && !start.time && "Choose a time"}>
              {(field) => <input {...field} type="time" value={start.time} onChange={(e) => changeStart({ time: e.target.value })} className={inputClass} />}
            </Field>
          )}
          <Field label="End Date (Optional)" error={endsEarly && "The end is before the start"}>
            {(field) => <input {...field} type="date" value={end.date} onChange={(e) => changeEnd({ date: e.target.value })} className={inputClass} />}
          </Field>
          {!event.allDay && hasEnd && (
            <Field label="End Time" error={triedToSave && endTimeMissing && "Choose a time, or clear the end date"}>
              {(field) => <input {...field} type="time" value={end.time} onChange={(e) => changeEnd({ time: e.target.value })} className={inputClass} />}
            </Field>
          )}
          <Choice label="Recurrence" value={event.recurrence} onChange={(recurrence) => update({ recurrence })} options={recurrences} />
        </FormSection>

        <FormSection Icon={MapPin} color="from-green-500 to-teal-500" title="Location" text="Where is the event?">
          <Field label="Location" hideLabel>
            {(field) => (
              <input {...field} placeholder="Add location (optional)" value={event.location} onChange={(e) => update({ location: e.target.value })} className={inputClass} />
            )}
          </Field>
        </FormSection>

        <FormSection Icon={Users} color="from-purple-500 to-pink-500" title="Attendees" text="Who's attending?">
          <fieldset className="space-y-3">
            <legend className="sr-only">Attendees</legend>
            {members.map((member) => {
              const isGoing = event.attendees.includes(member.userId);
              return (
                <label
                  key={member.userId}
                  className="flex items-center space-x-3 p-3 rounded-xl cursor-pointer"
                  style={{ background: "var(--surface-secondary)", border: `1px solid ${isGoing ? "var(--primary)" : "var(--border-strong)"}` }}
                >
                  <input
                    type="checkbox"
                    checked={isGoing}
                    onChange={() =>
                      update({ attendees: isGoing ? event.attendees.filter((id) => id !== member.userId) : [...event.attendees, member.userId] })
                    }
                    className="w-5 h-5"
                    style={{ accentColor: "var(--primary)" }}
                  />
                  <span style={{ color: "var(--text-primary)" }}>{formatShortName(member.user.firstName, null, member.user.email)}</span>
                </label>
              );
            })}
          </fieldset>
        </FormSection>

        <FormSection Icon={Bell} color="from-orange-500 to-red-500" title="Notifications & Style" text="Set reminders and appearance">
          <Choice label="Reminder" value={event.reminder} onChange={(reminder) => update({ reminder })} options={reminders} />
          <fieldset>
            <legend className="text-sm font-medium mb-2" style={{ color: "var(--text-secondary)" }}>Event Color</legend>
            <div className="flex flex-wrap gap-3">
              {Object.entries(colors).map(([color, name]) => (
                <button
                  key={color}
                  type="button"
                  aria-label={name}
                  aria-pressed={event.color === color}
                  onClick={() => update({ color })}
                  className="w-12 h-12 rounded-xl"
                  style={{
                    backgroundColor: color,
                    boxShadow: event.color === color ? "0 0 0 3px var(--background), 0 0 0 6px var(--primary)" : "0 2px 4px rgba(0,0,0,0.1)",
                  }}
                />
              ))}
            </div>
          </fieldset>
        </FormSection>

        <FormSection Icon={FileText} color="from-indigo-500 to-purple-500" title="Notes" text="Additional information">
          <Field label="Notes" hideLabel>
            {(field) => (
              <textarea {...field} placeholder="Add notes, agenda items, or links..." value={event.notes} onChange={(e) => update({ notes: e.target.value })} className={longText} />
            )}
          </Field>
        </FormSection>
      </div>

      <SubmitBar label="Create Event" pendingLabel="Creating…" isPending={createMutation.isPending} onSubmit={save} />
    </div>
  );
}
