import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Bell, CalendarDays, CheckSquare, FileText, ListTodo, User } from "lucide-react";
import { useLocation } from "wouter";
import {
  choreReminders, choreRepeats, DAY_END, isDay, momentAt, momentOf, reminderMoment, reminderName, repeatName, type Reminder,
} from "@shared/dates";
import { useHomeTime, useHousehold, useNames } from "@/hooks/use-household";
import { useReminderProblem } from "@/hooks/use-reminder-problem";
import { choreCategories, priorities } from "@/lib/categories";
import { Fleeting } from "@/lib/focus";
import { refresh } from "@/lib/live";
import { apiRequest } from "@/lib/queryClient";
import { homeClock } from "@/lib/time-zones";
import BackButton from "@/components/back-button";
import { Choice } from "@/components/choice";
import { Field, focusFirstProblem, inputClass } from "@/components/field";
import { FormSection } from "@/components/form-section";
import { SubmitBar } from "@/components/submit-bar";

const durations: [string, string][] = [
  ["15", "15 minutes"], ["30", "30 minutes"], ["45", "45 minutes"], ["60", "1 hour"],
  ["90", "1.5 hours"], ["120", "2 hours"], ["180", "3 hours"], ["240", "4 hours"],
];
/** Chosen when it does not matter who does it. Nobody is chosen until someone picks. */
const ANYONE = "anyone";
const longText = "w-full min-h-[100px] p-4 rounded-xl resize-none text-base";

export function AddChore() {
  const [, setLocation] = useLocation();
  const members = useHousehold().data?.members ?? [];
  const nameOf = useNames();
  const { zone, today } = useHomeTime();
  const reminderProblem = useReminderProblem("chore");
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const [triedToSave, setTriedToSave] = useState(false);
  const [subtask, setSubtask] = useState("");
  // One id for this draft. If an answer gets lost and it is saved again, it is still one chore.
  const [id] = useState(() => crypto.randomUUID());
  const [chore, setChore] = useState({
    title: "",
    description: "",
    assignedTo: "",
    dueDate: today,
    dueTime: "",
    priority: "medium",
    repeats: "none",
    category: "general",
    estimatedDuration: "30",
    reminder: "none",
    notes: "",
    subtasks: [] as string[],
  });
  const update = (changes: Partial<typeof chore>) => setChore((current) => ({ ...current, ...changes }));

  useEffect(() => {
    window.scrollTo(0, 0);
    const handleScroll = () => setHeaderScrolled(window.scrollY > 10);
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Someone can move out while this is open. Then nobody is chosen.
  const assignedTo = chore.assignedTo === ANYONE || members.some(({ userId }) => userId === chore.assignedTo) ? chore.assignedTo : "";
  const allDay = !chore.dueTime;
  const dueMoment = () => momentAt({ date: chore.dueDate, time: chore.dueTime || DAY_END }, zone);
  const reminder = chore.reminder === "none" ? null : (chore.reminder as Reminder);
  const isTooLate = !!reminder && isDay(chore.dueDate) && reminderMoment(momentOf(dueMoment(), allDay, zone), reminder, zone) <= new Date();

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest("POST", "/api/chores", {
        id,
        title: chore.title,
        description: chore.description.trim(),
        assignedTo: assignedTo === ANYONE ? null : assignedTo,
        dueDate: dueMoment(),
        allDay,
        timeZone: zone,
        priority: chore.priority,
        repeats: chore.repeats === "none" ? null : chore.repeats,
        category: chore.category,
        estimatedDuration: Number(chore.estimatedDuration),
        reminder,
        notes: chore.notes.trim(),
        // One that was typed but not added yet still counts.
        subtasks: [...chore.subtasks, subtask.trim()].filter(Boolean),
      }),
    onSuccess: () => refresh("chores"),
  });
  const save = () => {
    setTriedToSave(true);
    if (chore.title.trim() && assignedTo && isDay(chore.dueDate)) createMutation.mutate(undefined, { onSuccess: () => setLocation("/chores") }); // unless they have left this page by then
    else focusFirstProblem();
  };
  const addSubtask = () => {
    if (!subtask.trim()) return;
    update({ subtasks: [...chore.subtasks, subtask.trim()] });
    setSubtask("");
  };

  return (
    <div className="page-container page-transition">
      <div className={`floating-header ${headerScrolled ? "scrolled" : ""}`}>
        <div className="page-header">
          <div className="flex items-center space-x-3">
            <BackButton to="/chores" />
            <div>
              <h1 className="page-title">Create Chore</h1>
              <p className="page-subtitle">Add a new task or chore</p>
            </div>
          </div>
        </div>
      </div>

      <div className="content-with-header px-6 space-y-6 pb-6">
        <FormSection Icon={ListTodo} color="from-blue-500 to-blue-600" title="Chore Details" text="What needs to be done?">
          <Field label="What's the task?" hideLabel error={triedToSave && !chore.title.trim() && "Give the chore a name"}>
            {(field) => (
              <input
                {...field}
                placeholder="What's the task?"
                maxLength={255}
                value={chore.title}
                onChange={(e) => update({ title: e.target.value })}
                className={`${inputClass} text-lg font-medium`}
              />
            )}
          </Field>
          <Field label="More details" hideLabel>
            {(field) => (
              <textarea {...field} placeholder="Add more details (optional)" value={chore.description} onChange={(e) => update({ description: e.target.value })} className={longText} />
            )}
          </Field>
          <Choice label="Category" hideLabel value={chore.category} onChange={(category) => update({ category })} options={choreCategories.map((c) => [c.value, c.label])} />
        </FormSection>

        <FormSection Icon={User} color="from-purple-500 to-pink-500" title="Assignment" text="Who's responsible?">
          <Choice
            label="Who does it"
            hideLabel
            placeholder="Select household member..."
            error={triedToSave && !assignedTo && "Choose who does it"}
            value={assignedTo}
            onChange={(assignedTo) => update({ assignedTo })}
            options={[
              ...members.map((member): [string, string] => [member.userId, nameOf(member.userId)]),
              [ANYONE, "Anyone"],
            ]}
          />
          <Choice label="Priority" hideLabel value={chore.priority} onChange={(priority) => update({ priority })} options={priorities.map((p) => [p.value, `${p.label} priority`])} />
        </FormSection>

        <FormSection Icon={CalendarDays} color="from-blue-500 to-cyan-500" title="Schedule" text="When is it due?">
          <Field label="Due Date" error={triedToSave && !isDay(chore.dueDate) && "Choose a date"}>
            {(field) => <input {...field} type="date" value={chore.dueDate} onChange={(e) => update({ dueDate: e.target.value })} className={inputClass} />}
          </Field>
          <Field label="Due Time (Optional)" hint={homeClock(zone, isDay(chore.dueDate) ? dueMoment() : new Date())}>
            {(field) => <input {...field} type="time" value={chore.dueTime} onChange={(e) => update({ dueTime: e.target.value })} className={inputClass} />}
          </Field>
          <Choice label="Estimated Duration" value={chore.estimatedDuration} onChange={(estimatedDuration) => update({ estimatedDuration })} options={durations} />
          <Choice
            label="Recurrence"
            value={chore.repeats}
            onChange={(repeats) => update({ repeats })}
            options={[["none", "One-time task"], ...choreRepeats.map((repeats): [string, string] => [repeats, repeatName(repeats)])]}
            hint={chore.repeats === "none" ? null : "The next one appears once this one is done."}
          />
        </FormSection>

        <FormSection Icon={Bell} color="from-orange-500 to-red-500" title="Reminders" text="Get notified before it's due">
          <Choice
            label="Reminder"
            hideLabel
            value={chore.reminder}
            onChange={(reminder) => update({ reminder })}
            options={[["none", "No reminder"], ...choreReminders.map((reminder): [string, string] => [reminder, reminderName(reminder)])]}
            hint={reminder && (reminderProblem ?? (isTooLate ? "That moment has already passed, so this one gets no reminder." : null))}
          />
        </FormSection>

        <FormSection Icon={CheckSquare} color="from-green-500 to-teal-500" title="Subtasks" text="Break it down into smaller steps">
          <div className="flex gap-2">
            <Field label="Subtask" hideLabel className="flex-1">
              {(field) => (
                <input
                  {...field}
                  placeholder="Add a subtask"
                  value={subtask}
                  onChange={(e) => setSubtask(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    addSubtask();
                  }}
                  className="w-full h-12 px-4 rounded-xl text-base"
                />
              )}
            </Field>
            <button
              type="button"
              onClick={addSubtask}
              className="px-4 h-12 rounded-xl font-medium text-white"
              style={{ background: "var(--primary-fill)" }}
            >
              Add
            </button>
          </div>
          {chore.subtasks.length > 0 && (
            <ul className="space-y-2">
              {chore.subtasks.map((task, index) => (
                <Fleeting
                  as="li"
                  key={index}
                  className="flex items-center justify-between gap-3 pl-3 rounded-xl"
                  style={{ background: "var(--surface-secondary)", border: "1px solid var(--border)", color: "var(--text-primary)" }}
                >
                  <span className="min-w-0 break-words">{task}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${task}`}
                    onClick={() => update({ subtasks: chore.subtasks.filter((_, i) => i !== index) })}
                    className="min-h-11 px-3 text-sm font-medium"
                    style={{ color: "var(--negative)" }}
                  >
                    Remove
                  </button>
                </Fleeting>
              ))}
            </ul>
          )}
        </FormSection>

        <FormSection Icon={FileText} color="from-indigo-500 to-purple-500" title="Notes" text="Any additional information">
          <Field label="Notes" hideLabel>
            {(field) => (
              <textarea
                {...field}
                placeholder="Add notes, instructions, or special requirements..."
                value={chore.notes}
                onChange={(e) => update({ notes: e.target.value })}
                className={longText}
              />
            )}
          </Field>
        </FormSection>
      </div>

      <SubmitBar label="Create Chore" pendingLabel="Creating…" isPending={createMutation.isPending} onSubmit={save} />
    </div>
  );
}
