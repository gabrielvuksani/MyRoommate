import { useId, useState } from "react";
import { Calendar, CheckCircle, ChevronDown, FileText, Repeat, Trash2, Users } from "lucide-react";
import type { DeleteExpenseRequest, ExpenseDetails, Sent } from "@shared/schema";
import { isOwed, isSettled, owedOn, showMoney, toCents, totalsFor } from "@shared/money";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardContent } from "@/components/ui/card";
import { expenseCategory } from "@/lib/categories";
import { useHomeTime } from "@/hooks/use-household";
import { pastLabel, repeatText, writeDate } from "@/lib/dates";
import { Fleeting } from "@/lib/focus";
import { Confirm } from "./confirm";

interface ExpenseCardProps {
  expense: Sent<ExpenseDetails>;
  /** What to call each person on it. */
  nameOf: (id: string) => string;
  onSettle: (change: { splitId: string; settled: boolean }) => void;
  onStopRepeating: (id: string) => void;
  onDelete: (bill: { id: string } & DeleteExpenseRequest) => void;
}

export default function ExpenseCard({ expense, nameOf, onSettle, onStopRepeating, onDelete }: ExpenseCardProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const detailsId = useId();
  const { user } = useAuth();
  const { today } = useHomeTime();

  const category = expenseCategory(expense.category);
  const { paidBy, splits } = expense;
  const debts = splits.filter((split) => isOwed({ ...split, settled: false }, paidBy));
  const open = debts.filter((split) => isOwed(split, paidBy));
  const settled = isSettled(expense);
  const owed = owedOn(expense);
  const percentSettled = settled ? 100 : Math.round((1 - open.length / debts.length) * 100);
  const { owedToYouCents, youOweCents } = totalsFor([expense], user!.id);

  return (
    <Fleeting as={Card} className="glass-card relative overflow-hidden">
      {percentSettled > 0 && !settled && (
        <div className="absolute top-0 left-0 w-full h-0.5 bg-gray-200 dark:bg-gray-700">
          <div className="h-full bg-green-500" style={{ width: `${percentSettled}%` }} />
        </div>
      )}

      <CardContent className="p-0">
        <h3>
          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            aria-expanded={isExpanded}
            aria-controls={detailsId}
            className="focus-inset w-full p-4 text-left rounded-[20px]"
          >
            <span className="flex items-start justify-between gap-3">
              <span className="flex items-start gap-3 flex-1 min-w-0">
                <span className="p-2 rounded-xl flex-shrink-0" style={{ background: `${category.color}1f`, color: category.color }}>
                  <category.Icon size={20} aria-hidden />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-semibold break-words text-gray-900 dark:text-white">{expense.title}</span>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs text-gray-600 dark:text-gray-400">
                    <span className="flex items-center gap-1">
                      <Users size={12} className="shrink-0" aria-hidden />
                      {nameOf(paidBy)} paid
                    </span>
                    <span className="flex items-center gap-1">
                      <Calendar size={12} aria-hidden />
                      {pastLabel(expense.date, today)}
                    </span>
                    {expense.repeats && (
                      <span className="flex items-center gap-1" style={expense.nextOn ? undefined : { color: "var(--negative)" }}>
                        <Repeat size={12} className="shrink-0" aria-hidden />
                        {expense.nextOn ? `${repeatText(expense.repeats)}, next on ${writeDate(expense.nextOn, today)}` : "Stopped repeating"}
                      </span>
                    )}
                  </span>
                </span>
              </span>

              <span className="flex items-start gap-2">
                <span className="text-right">
                  <span className="block text-lg font-bold text-gray-900 dark:text-white">{showMoney(toCents(expense.amount))}</span>
                  {settled ? (
                    <span className="flex items-center justify-end gap-1 text-xs mt-0.5" style={{ color: "var(--positive)" }}>
                      <CheckCircle size={12} aria-hidden />
                      Settled
                    </span>
                  ) : (
                    percentSettled > 0 && (
                      <span className="block text-xs text-gray-600 dark:text-gray-400 mt-0.5">{percentSettled}% settled</span>
                    )
                  )}
                </span>
                <ChevronDown
                  size={20}
                  aria-hidden
                  className={`text-gray-400 transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}`}
                />
              </span>
            </span>

            {!isExpanded && youOweCents > 0 && (
              <span className="ml-12 mt-2 flex justify-between text-xs" style={{ color: "var(--negative)" }}>
                <span className="font-medium">You owe</span>
                <span className="font-bold">{showMoney(youOweCents)}</span>
              </span>
            )}
            {!isExpanded && owedToYouCents > 0 && (
              <span className="ml-12 mt-2 flex justify-between text-xs" style={{ color: "var(--positive)" }}>
                <span className="font-medium">Others owe you</span>
                <span className="font-bold">{showMoney(owedToYouCents)}</span>
              </span>
            )}
          </button>
        </h3>

        {isExpanded && (
          <div id={detailsId} className="mx-4 mb-4 pt-4 border-t border-gray-200 dark:border-gray-700/50 animate-fade-in">
            {expense.repeats && !expense.nextOn && (
              <p className="mb-4 text-xs" style={{ color: "var(--text-secondary)" }}>
                Someone on this bill moved out, so no new ones are added. To keep it going, add it again.
              </p>
            )}
            {expense.notes?.trim() && (
              <div className="mb-4">
                <h4 className="text-xs font-medium text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1 flex items-center gap-1">
                  <FileText size={12} aria-hidden />
                  Notes
                </h4>
                <p className="text-xs break-words whitespace-pre-wrap text-gray-600 dark:text-gray-400 bg-gray-50 dark:bg-gray-800/50 p-3 rounded-lg">
                  {expense.notes}
                </p>
              </div>
            )}

            <h4 className="text-xs font-medium text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-3">Shares</h4>
            <ul className="space-y-2">
              {splits.map((split) => {
                const name = nameOf(split.userId);
                const isDebt = debts.includes(split);
                const isPaid = isDebt && split.settled;
                return (
                  <li
                    key={split.id}
                    className="flex items-center justify-between gap-3 p-3 rounded-xl"
                    style={{ background: "var(--surface-secondary)" }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        aria-hidden
                        className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-xs font-bold ${
                          isPaid
                            ? "bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-300"
                            : "bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300"
                        }`}
                      >
                        {name[0]}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium break-words text-gray-900 dark:text-white">{name}</p>
                        <p className="text-xs text-gray-600 dark:text-gray-400">
                          {split.userId === paidBy
                            ? `Own share ${showMoney(toCents(split.amount))}`
                            : !isDebt
                              ? "Nothing to pay"
                              : `${isPaid ? "Paid back" : "Owes"} ${showMoney(toCents(split.amount))}`}
                        </p>
                      </div>
                    </div>

                    {isDebt && (
                      <button
                        type="button"
                        onClick={() => onSettle({ splitId: split.id, settled: !split.settled })}
                        aria-label={split.settled ? `Undo ${name}'s payment` : `Settle ${name}'s share`}
                        className={`shrink-0 min-h-11 min-w-11 px-4 rounded-lg text-xs font-semibold ${split.settled ? "" : "bg-green-700 text-white"}`}
                        style={split.settled ? { color: "var(--text-secondary)", border: "1px solid var(--border-strong)" } : undefined}
                      >
                        {split.settled ? "Undo" : "Settle"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>

            <div className="flex items-center justify-end gap-3 mt-4 pt-2 border-t border-gray-200 dark:border-gray-700/50">
              {expense.nextOn && (
                <Confirm
                  trigger={
                    <button
                      type="button"
                      aria-label={`Stop repeating ${expense.title}`}
                      className="mr-auto min-h-11 px-4 rounded-lg text-xs font-semibold"
                      style={{ color: "var(--text-secondary)", border: "1px solid var(--border-strong)" }}
                    >
                      Stop repeating
                    </button>
                  }
                  title={`Stop repeating “${expense.title}”?`}
                  description="No new bills are added. This one and the earlier ones stay."
                  action="Stop repeating"
                  onConfirm={() => onStopRepeating(expense.id)}
                />
              )}
              <Confirm
                trigger={
                  <button
                    type="button"
                    aria-label={`Delete ${expense.title}`}
                    className="h-11 w-11 flex items-center justify-center rounded-lg"
                    style={{ color: "var(--negative)" }}
                  >
                    <Trash2 size={18} aria-hidden />
                  </button>
                }
                title={`Delete “${expense.title}”?`}
                description={
                  (settled
                    ? "It goes away for everyone in the household."
                    : `It goes away for everyone, along with the ${showMoney(owed)} still owed.`) +
                  (expense.nextOn ? " It also stops repeating." : "")
                }
                action="Delete bill"
                onConfirm={() => onDelete({ id: expense.id, repeats: !!expense.nextOn, owed })}
              />
            </div>
          </div>
        )}
      </CardContent>
    </Fleeting>
  );
}
