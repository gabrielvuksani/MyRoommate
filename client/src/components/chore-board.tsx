import { useId, useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle, Calendar, CheckCircle2, ChevronDown, Circle, Clock, FileText, PlayCircle, Repeat, Timer, Trash2, User,
} from "lucide-react";
import { Link } from "wouter";
import { dayOf, reminderName } from "@shared/dates";
import { useHomeTime, useNames } from "@/hooks/use-household";
import { choreCategory } from "@/lib/categories";
import { isLate, sortChores, type ChoreRow } from "@/lib/chores";
import { dueLabel, repeatText, writeTime } from "@/lib/dates";
import { Fleeting } from "@/lib/focus";
import { Confirm } from "./confirm";

type Status = ChoreRow["status"];

interface ChoreBoardProps {
  chores: ChoreRow[];
  onChangeStatus: (change: { id: string; status: Status }) => void;
  onStopRepeating: (id: string) => void;
  onDelete: (chore: { id: string; repeats: boolean }) => void;
}

/** Every round of a repeating chore leaves one behind, so the rest wait behind a button. */
const DONE_SHOWN = 10;

// What one tap on the status does next.
const statuses = {
  todo: { Icon: Circle, look: "text-gray-600 dark:text-gray-300 bg-gray-500/10", next: "doing", say: (t: string) => `Start ${t}` },
  doing: { Icon: PlayCircle, look: "text-blue-700 dark:text-blue-300 bg-blue-500/10", next: "done", say: (t: string) => `Mark ${t} as done` },
  done: { Icon: CheckCircle2, look: "text-emerald-700 dark:text-emerald-300 bg-emerald-500/10", next: "todo", say: (t: string) => `Reopen ${t}` },
} as const;

export default function ChoreBoard({ chores, ...actions }: ChoreBoardProps) {
  const { open, done } = useMemo(() => sortChores(chores), [chores]);
  const nameOf = useNames(chores.flatMap(({ assignedUser, completedByUser }) => [assignedUser, completedByUser]));
  const [showsAll, setShowsAll] = useState(false);
  const hidden = showsAll ? 0 : Math.max(0, done.length - DONE_SHOWN);

  if (chores.length === 0) {
    return (
      <Fleeting className="text-center py-12">
        <CheckCircle2 size={28} className="mx-auto mb-4" style={{ color: "var(--text-secondary)" }} aria-hidden />
        <h3 className="text-lg font-semibold mb-2" style={{ color: "var(--text-primary)" }}>No chores yet</h3>
        <p className="mb-6" style={{ color: "var(--text-secondary)" }}>Start tracking household tasks and responsibilities</p>
        <Link
          href="/add-chore"
          className="inline-block px-6 py-3 rounded-xl font-medium btn-animated text-white"
          style={{ background: "var(--primary-fill)" }}
        >
          Create a Task
        </Link>
      </Fleeting>
    );
  }
  const card = (chore: ChoreRow) => <ChoreCard key={chore.id} chore={chore} nameOf={nameOf} {...actions} />;
  return (
    <div className="space-y-3">
      {/* Two lists, so a chore that is finished leaves one and the others stay as they are. In one list the browser would
          take the focus away from cards that are only moved. */}
      {open.map(card)}
      {done.slice(0, done.length - hidden).map(card)}
      {hidden > 0 && (
        <Fleeting
          as="button"
          type="button"
          onClick={() => setShowsAll(true)}
          className="w-full min-h-11 px-4 rounded-xl text-sm font-semibold"
          style={{ background: "var(--surface-secondary)", border: "1px solid var(--border-strong)", color: "var(--text-primary)" }}
        >
          Show {hidden} more finished
        </Fleeting>
      )}
    </div>
  );
}

interface ChoreCardProps extends Omit<ChoreBoardProps, "chores"> {
  chore: ChoreRow;
  /** What to call whoever it is for, or has done it. */
  nameOf: (id: string) => string;
}

function ChoreCard({ chore, nameOf, onChangeStatus, onStopRepeating, onDelete }: ChoreCardProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const detailsId = useId();
  const { Icon, look, next, say } = statuses[chore.status];
  const isDone = chore.status === "done";
  const late = isLate(chore);
  const { zone, today } = useHomeTime();
  const dueDay = chore.dueDate && dayOf(chore.dueDate, zone);
  const dueTime = chore.dueDate && !chore.allDay ? writeTime(chore.dueDate, zone) : null;

  return (
    <Fleeting
      className="overflow-hidden rounded-[20px]"
      style={{
        background: "var(--surface-secondary)",
        border: `1px solid ${isExpanded ? "var(--primary)" : "var(--border-strong)"}`,
        boxShadow: "0 2px 12px rgba(0, 0, 0, 0.1)",
      }}
    >
      <div className="flex items-start">
        <button
          type="button"
          onClick={() => onChangeStatus({ id: chore.id, status: next })}
          aria-label={say(chore.title)}
          className={`m-3 mr-0 h-11 w-11 shrink-0 rounded-xl flex items-center justify-center ${look}`}
        >
          <Icon size={20} aria-hidden />
        </button>
        <h3 className="flex-1 min-w-0">
          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            aria-expanded={isExpanded}
            aria-controls={detailsId}
            className="focus-inset w-full min-h-[68px] p-3 flex items-start justify-between gap-3 text-left rounded-[20px]"
          >
            <span className="min-w-0">
              <span
                className={`block text-sm font-semibold break-words ${isDone ? "line-through" : ""}`}
                style={{ color: isDone ? "var(--text-secondary)" : "var(--text-primary)" }}
              >
                {chore.title}
              </span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs" style={{ color: "var(--text-secondary)" }}>
                <span className="flex items-center gap-1">
                  <User size={12} className="shrink-0" aria-hidden />
                  {chore.completedBy ? `Done by ${nameOf(chore.completedBy)}` : chore.assignedTo ? nameOf(chore.assignedTo) : "Anyone"}
                </span>
                {dueDay && (
                  <span className="flex items-center gap-1" style={late ? { color: "var(--negative)", fontWeight: 500 } : undefined}>
                    <Calendar size={12} className="shrink-0" aria-hidden />
                    {late ? `Overdue: ${dueLabel(dueDay, today)}` : dueLabel(dueDay, today)}
                  </span>
                )}
                {chore.repeats && (
                  <span className="flex items-center gap-1">
                    <Repeat size={12} className="shrink-0" aria-hidden />
                    {repeatText(chore.repeats)}
                  </span>
                )}
              </span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              {(chore.priority === "high" || chore.priority === "urgent") && !isDone && (
                <span className="flex items-center gap-1 text-xs font-medium text-orange-700 dark:text-orange-300">
                  <AlertTriangle size={14} aria-hidden />
                  {chore.priority === "urgent" ? "Urgent" : "High"}
                </span>
              )}
              <ChevronDown size={20} aria-hidden className={`text-gray-400 transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}`} />
            </span>
          </button>
        </h3>
      </div>

      {isExpanded && (
        <div id={detailsId} className="mx-4 mb-4 pt-4 border-t border-gray-200 dark:border-gray-700/50 animate-fade-in">
          {chore.description && (
            <p className="text-xs break-words mb-4" style={{ color: "var(--text-secondary)" }}>{chore.description}</p>
          )}
          <dl className="grid grid-cols-2 gap-3 mb-4 text-xs">
            <Detail label="Category">{choreCategory(chore.category).label}</Detail>
            <Detail label="Priority"><span className="capitalize">{chore.priority}</span></Detail>
            {dueTime && <Detail label="Time" Icon={Clock}>{dueTime}</Detail>}
            {chore.reminder && <Detail label="Reminder">{reminderName(chore.reminder)}</Detail>}
            {chore.estimatedDuration && <Detail label="Duration" Icon={Timer}>{chore.estimatedDuration} minutes</Detail>}
          </dl>

          {!!chore.subtasks?.length && (
            <div className="mb-4">
              <h4 className="text-xs font-medium text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-2">
                Subtasks ({chore.subtasks.length})
              </h4>
              <ul className="list-disc pl-5 space-y-1 text-xs" style={{ color: "var(--text-secondary)" }}>
                {chore.subtasks.map((subtask, index) => <li key={index}>{subtask}</li>)}
              </ul>
            </div>
          )}

          {chore.notes?.trim() && (
            <div className="mb-4">
              <h4 className="text-xs font-medium text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-2 flex items-center gap-1">
                <FileText size={12} aria-hidden />
                Notes
              </h4>
              <p className="text-xs break-words whitespace-pre-wrap leading-relaxed text-gray-600 dark:text-gray-400 bg-gray-50 dark:bg-gray-800/50 p-3 rounded-lg">
                {chore.notes}
              </p>
            </div>
          )}

          {chore.repeats && (
            <div className="flex items-center justify-between gap-3 mb-4 text-xs font-medium" style={{ color: "var(--text-primary)" }}>
              {repeatText(chore.repeats)}
              <Confirm
                trigger={
                  <button
                    type="button"
                    aria-label={`Stop repeating ${chore.title}`}
                    className="min-h-11 shrink-0 px-4 rounded-lg text-xs font-semibold"
                    style={{ color: "var(--text-secondary)", border: "1px solid var(--border-strong)" }}
                  >
                    Stop repeating
                  </button>
                }
                title={`Stop repeating “${chore.title}”?`}
                description="This one stays, and no new one appears when it is done."
                action="Stop repeating"
                onConfirm={() => onStopRepeating(chore.id)}
              />
            </div>
          )}

          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => onChangeStatus({ id: chore.id, status: next })}
              className={`min-h-11 px-4 rounded-lg text-xs font-semibold text-white ${
                isDone ? "bg-gray-600" : chore.status === "doing" ? "bg-emerald-700" : "bg-blue-600"
              }`}
            >
              {isDone ? "Reopen" : chore.status === "doing" ? "Mark Complete" : "Start Task"}
            </button>
            <Confirm
              trigger={
                <button
                  type="button"
                  aria-label={`Delete ${chore.title}`}
                  className="h-11 w-11 flex items-center justify-center rounded-lg"
                  style={{ color: "var(--negative)" }}
                >
                  <Trash2 size={18} aria-hidden />
                </button>
              }
              title={`Delete “${chore.title}”?`}
              description={`It goes away for everyone in the household${chore.repeats ? ", and stops repeating" : ""}.`}
              action="Delete chore"
              onConfirm={() => onDelete({ id: chore.id, repeats: !!chore.repeats })}
            />
          </div>
        </div>
      )}
    </Fleeting>
  );
}

function Detail({ label, Icon, children }: { label: string; Icon?: typeof Clock; children: ReactNode }) {
  return (
    <div>
      <dt style={{ color: "var(--text-secondary)" }}>{label}</dt>
      <dd className="font-medium flex items-center gap-1" style={{ color: "var(--text-primary)" }}>
        {Icon && <Icon size={12} aria-hidden />}
        {children}
      </dd>
    </div>
  );
}
