import { CheckCircle, Scale } from "lucide-react";
import type { ExpenseDetails, HouseholdDetails, HouseholdUser, Sent } from "@shared/schema";
import { debtsFor, showMoney } from "@shared/money";
import { Card, CardContent } from "@/components/ui/card";
import { formatShortName } from "@/lib/nameUtils";
import { QuickAvatar } from "./ProfileAvatar";

interface BalanceBreakdownProps {
  expenses: Sent<ExpenseDetails>[];
  currentUserId: string;
  members: Sent<HouseholdDetails>["members"];
}

export default function BalanceBreakdown({ expenses, currentUserId, members }: BalanceBreakdownProps) {
  // Names come from the bills, so people who have moved out are still here.
  const people = new Map<string, HouseholdUser>();
  for (const expense of expenses) {
    people.set(expense.paidBy, expense.paidByUser);
    for (const split of expense.splits) people.set(split.userId, split.user);
  }
  const livesHere = new Set(members.map((member) => member.userId));
  const debts = debtsFor(expenses, currentUserId)
    .map((debt) => ({ ...debt, net: debt.owesYou - debt.youOwe }))
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net));

  if (debts.length === 0) {
    return (
      <Card className="glass-card">
        <CardContent className="p-6 flex items-center justify-center gap-3">
          <CheckCircle size={24} style={{ color: "var(--positive)" }} aria-hidden />
          <p className="text-sm font-medium" style={{ color: "var(--text-secondary)" }}>
            {expenses.length === 0 ? "Nothing is owed" : "You have nothing left to pay back or collect"}
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="glass-card">
      <CardContent className="p-6">
        <h2 className="text-sm font-semibold mb-4" style={{ color: "var(--text-primary)" }}>
          Who owes whom
        </h2>
        <ul className="space-y-3">
          {debts.map(({ userId, owesYou, youOwe, net }) => {
            const person = people.get(userId);
            const color = net > 0 ? "var(--positive)" : net < 0 ? "var(--negative)" : "var(--text-secondary)";
            return (
              <li
                key={userId}
                className="flex items-start gap-3 p-3 rounded-xl"
                style={{ background: "var(--surface-secondary)", border: "1px solid var(--border)" }}
              >
                <QuickAvatar user={person} size="sm" />
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-sm break-words" style={{ color: "var(--text-primary)" }}>
                    {formatShortName(person?.firstName ?? null, null, person?.email)}
                    {!livesHere.has(userId) && person?.email && ( // a former member has none
                      <span className="font-normal" style={{ color: "var(--text-secondary)" }}> (moved out)</span>
                    )}
                  </p>
                  <p className="text-xs font-medium" style={{ color }}>
                    {net > 0 ? "owes you" : net < 0 ? "you owe" : "cancels out"}
                  </p>
                  {owesYou > 0 && youOwe > 0 && (
                    <p className="text-xs mt-1" style={{ color: "var(--text-secondary)" }}>
                      {net === 0
                        ? `You each owe ${showMoney(youOwe)}`
                        : `${showMoney(owesYou)} to you, ${showMoney(youOwe)} from you`}
                    </p>
                  )}
                </div>
                {net === 0 ? (
                  <Scale size={20} className="shrink-0" style={{ color }} aria-hidden />
                ) : (
                  <p className="shrink-0 font-bold text-lg leading-tight" style={{ color }}>{showMoney(Math.abs(net))}</p>
                )}
              </li>
            );
          })}
        </ul>
        <p className="pt-4 text-xs text-center" style={{ color: "var(--text-secondary)" }}>
          Open a bill below to see each share
        </p>
      </CardContent>
    </Card>
  );
}
