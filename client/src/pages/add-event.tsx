import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Bell, Calendar, Clock, FileText, MapPin, Users } from "lucide-react";
import { useLocation, useSearch } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import {
  addMinutes, DAY_END, endAfter, eventRepeats, isDay, minutesBetween, momentAt, nextEventMoment, outlastsRepeat, reminderMoment, reminderName,
  reminders, repeatName, wallTime, type Reminder, type Repeats, type WallTime,
} from "@shared/dates";
import { useHomeTime, useHousehold } from "@/hooks/use-household";
import { useReminderProblem } from "@/hooks/use-reminder-problem";
import { eventTypes } from "@/lib/categories";
import { refresh } from "@/lib/live";
import { formatShortName } from "@/lib/nameUtils";
import { apiRequest } from "@/lib/queryClient";
import { homeClock } from "@/lib/time-zones";
import BackButton from "@/components/back-button";
import { Choice } from "@/components/choice";
import { Field, FieldError, focusFirstProblem, inputClass } from "@/components/field";
import { FormSection } from "@/components/form-section";
import { SubmitBar } from "@/components/submit-bar";
import { Switch } from "@/components/ui/switch";

const colors = {
  "#3B82F6": "Blue", "#10B981": "Green", "#F59E0B": "Amber", "#EF4444": "Red", "#EC4899": "Pink",
  "#8B5CF6": "Purple", "#6366F1": "Indigo", "#14B8A6": "Teal", "#F97316": "Orange", "#6B7280": "Gray",
};
const DAY = 24 * 60;
const longText = "w-full min-h-[100px] p-4 rounded-xl resize-none text-base";

export function AddEvent() {
  const [, setLocation] = useLocation();
  const { zone, today } = useHomeTime();
  const chosenDay = new URLSearchParams(useSearch()).get("date");
  const user = useAuth().user!;
  const members = useHousehold().data?.members ?? [];
  const reminderProblem = useReminderProblem("calendar");
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const [triedToSave, setTriedToSave] = useState(false);
  // One id for this draft. If an answer gets lost and it is saved again, it is still one event.
  const [id] = useState(() => crypto.randomUUID());

  const [start, setStart] = useState<WallTime>(() => ({ date: isDay(chosenDay) ? chosenDay : today, time: wallTime(new Date(), zone).time }));
  const [end, setEnd] = useState<WallTime>(() => addMinutes(start, 60)!);
  const [length, setLength] = useState(60);
  const [event, setEvent] = useState({
    title: "",
    description: "",
    allDay: false,
    location: "",
    type: "meeting",
    // With their names, because someone may move out before this is saved.
    guests: { [user.id]: formatShortName(user.firstName, user.email) } as Record<string, string>,
    repeats: "none",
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
  const startMissing = !isDay(start.date) || (!event.allDay && !start.time);
  const endTimeMissing = hasEnd && !event.allDay && !end.time;
  const endsEarly = event.allDay ? hasEnd && end.date < start.date : (minutesBetween(start, end) ?? 0) < 0;

  const endDayWrong = hasEnd && !isDay(end.date);
  const isComplete = !startMissing && !endTimeMissing && !endDayWrong;
  const repeats = event.repeats === "none" ? null : (event.repeats as Repeats);
  const reminder = event.reminder === "none" ? null : (event.reminder as Reminder);
  const times = () => {
    const startDate = momentAt(event.allDay ? { ...start, time: "00:00" } : start, zone);
    return { startDate, endDate: hasEnd ? endAfter(startDate, momentAt(event.allDay ? { ...end, time: DAY_END } : end, zone)) : null };
  };
  const lastsTooLong = isComplete && !endsEarly && outlastsRepeat({ ...times(), repeats }, zone);
  const nextMoment = isComplete ? nextEventMoment({ ...times(), repeats, allDay: event.allDay }, new Date(), zone) : null;
  // With no next time at all, it has already taken place.
  const isTooLate = !!reminder && isComplete && (!nextMoment || reminderMoment(nextMoment, reminder, zone) <= new Date());
  const clockNote = homeClock(zone, isComplete ? times().startDate : new Date());

  const livesHere = new Set(members.map((member) => member.userId));
  const choices = [
    ...members.map((member) => ({ userId: member.userId, name: formatShortName(member.user.firstName, member.user.email) })),
    ...Object.entries(event.guests).filter(([userId]) => !livesHere.has(userId)).map(([userId, name]) => ({ userId, name })),
  ];
  const someoneLeft = choices.length > members.length;
  const changeGuest = (userId: string, name: string) => {
    const { [userId]: isGoing, ...others } = event.guests;
    update({ guests: isGoing ? others : { ...others, [userId]: name } });
  };

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest("POST", "/api/calendar", {
        id,
        title: event.title,
        description: event.description.trim(),
        ...times(),
        timeZone: zone,
        type: event.type,
        allDay: event.allDay,
        location: event.location.trim(),
        repeats,
        reminder,
        color: event.color,
        attendees: Object.keys(event.guests),
        notes: event.notes.trim(),
      }),
    onSuccess: () => {
      refresh("events");
      setLocation("/calendar");
    },
  });
  const save = () => {
    setTriedToSave(true);
    if (event.title.trim() && isComplete && !endsEarly && !lastsTooLong && !someoneLeft) createMutation.mutate();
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
          <Field label="Start Date" error={triedToSave && !isDay(start.date) && "Choose a date"}>
            {(field) => <input {...field} type="date" value={start.date} onChange={(e) => changeStart({ date: e.target.value })} className={inputClass} />}
          </Field>
          {!event.allDay && (
            <Field label="Start Time" error={triedToSave && !start.time && "Choose a time"} hint={clockNote}>
              {(field) => <input {...field} type="time" value={start.time} onChange={(e) => changeStart({ time: e.target.value })} className={inputClass} />}
            </Field>
          )}
          <Field label="End Date (Optional)" error={endsEarly ? "The end is before the start" : triedToSave && endDayWrong && "Choose a date, or clear it"}>
            {(field) => <input {...field} type="date" value={end.date} onChange={(e) => changeEnd({ date: e.target.value })} className={inputClass} />}
          </Field>
          {!event.allDay && hasEnd && (
            <Field label="End Time" error={triedToSave && endTimeMissing && "Choose a time, or clear the end date"} hint={clockNote}>
              {(field) => <input {...field} type="time" value={end.time} onChange={(e) => changeEnd({ time: e.target.value })} className={inputClass} />}
            </Field>
          )}
          <Choice
            label="Recurrence"
            error={lastsTooLong && "It is still going on when it starts again. Make it shorter, or repeat it less often"}
            value={event.repeats}
            onChange={(repeats) => update({ repeats })}
            options={[["none", "Does not repeat"], ...eventRepeats.map((repeats): [string, string] => [repeats, repeatName(repeats)])]}
          />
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
            {choices.map(({ userId, name }) => {
              const isGoing = userId in event.guests;
              const hasLeft = !livesHere.has(userId);
              return (
                <label
                  key={userId}
                  className="flex items-center space-x-3 p-3 rounded-xl cursor-pointer"
                  style={{ background: "var(--surface-secondary)", border: `1px solid ${hasLeft ? "var(--negative)" : isGoing ? "var(--primary)" : "var(--border-strong)"}` }}
                >
                  <input
                    type="checkbox"
                    checked={isGoing}
                    onChange={() => changeGuest(userId, name)}
                    aria-invalid={hasLeft}
                    aria-describedby={hasLeft ? "guest-left" : undefined}
                    className="w-5 h-5"
                    style={{ accentColor: "var(--primary)" }}
                  />
                  <span style={{ color: "var(--text-primary)" }}>
                    {name}
                    {hasLeft && " (moved out)"}
                  </span>
                </label>
              );
            })}
            {someoneLeft && <FieldError id="guest-left">Untick whoever has moved out to save this</FieldError>}
            {Object.keys(event.guests).length === 0 && (
              <p role="status" className="text-xs" style={{ color: "var(--text-secondary)" }}>With nobody ticked, it is for everyone at home</p>
            )}
          </fieldset>
        </FormSection>

        <FormSection Icon={Bell} color="from-orange-500 to-red-500" title="Notifications & Style" text="Set reminders and appearance">
          <Choice
            label="Reminder"
            value={event.reminder}
            onChange={(reminder) => update({ reminder })}
            options={[["none", "No reminder"], ...reminders.map((reminder): [string, string] => [reminder, reminderName(reminder)])]}
            hint={
              reminder &&
              (reminderProblem ??
                (isTooLate ? `That moment has already passed, so ${repeats ? "the next time" : "this event"} gets no reminder.` : null))
            }
          />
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
