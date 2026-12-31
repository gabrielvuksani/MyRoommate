import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { DollarSign, Plus } from "lucide-react";
import { useLocation } from "wouter";
import type { DeleteExpenseRequest, ExpenseDetails, Sent } from "@shared/schema";
import { isSettled, totalsFor } from "@shared/money";
import { Fleeting } from "@/lib/focus";
import { refresh } from "@/lib/live";
import { apiRequest } from "@/lib/queryClient";
import { Amount } from "@/components/amount";
import ExpenseCard from "@/components/expense-card";
import BalanceBreakdown from "@/components/balance-breakdown";
import { SegmentedTabs } from "@/components/segmented-tabs";
import { waitingFor } from "@/components/load-state";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import { useHousehold, useNames } from "@/hooks/use-household";

type Tab = "all" | "unsettled" | "settled";

export default function Expenses() {
  const [, setLocation] = useLocation();
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>("all");
  const { user } = useAuth();

  useEffect(() => {
    window.scrollTo(0, 0);
    const handleScroll = () => setHeaderScrolled(window.scrollY > 20);
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const expensesQuery = useQuery<Sent<ExpenseDetails>[]>({ queryKey: ["/api/expenses"] });
  const householdQuery = useHousehold();
  const waiting = waitingFor("your bills", expensesQuery, householdQuery);

  const deleteMutation = useMutation({
    mutationFn: ({ id, ...told }: { id: string } & DeleteExpenseRequest) => apiRequest("DELETE", `/api/expenses/${id}`, told),
    onSettled: () => refresh("bills"), // also when someone else was first
  });
  const stopMutation = useMutation({
    mutationFn: (id: string) => apiRequest("PATCH", `/api/expenses/${id}`, { repeats: null }),
    onSettled: () => refresh("bills"), // also when someone else was first
  });
  const settleMutation = useMutation({
    mutationFn: ({ splitId, settled }: { splitId: string; settled: boolean }) =>
      apiRequest("PATCH", `/api/expense-splits/${splitId}`, { settled }),
    onSuccess: () => refresh("bills"),
  });

  const expenses = expensesQuery.data ?? [];
  const lists: Record<Tab, Sent<ExpenseDetails>[]> = {
    all: expenses,
    unsettled: expenses.filter((expense) => !isSettled(expense)),
    settled: expenses.filter(isSettled),
  };
  const { owedToYouCents, youOweCents } = totalsFor(expenses, user!.id);
  // The bills name people who have moved out, too.
  const nameOf = useNames(expenses.flatMap(({ paidByUser, splits }) => [paidByUser, ...splits.map((split) => split.user)]));

  return (
    <div className="page-container page-transition">
      <div className={`floating-header ${headerScrolled ? "scrolled" : ""}`}>
        <div className="page-header">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="page-title">Expenses</h1>
              <p className="page-subtitle">Track shared costs</p>
            </div>
            <button
              onClick={() => setLocation("/add-expense")}
              aria-label="Add expense"
              className="w-12 h-12 bg-gradient-to-br from-blue-500 to-blue-600 rounded-2xl flex items-center justify-center shadow-lg btn-animated"
            >
              <Plus size={24} className="text-white" aria-hidden />
            </button>
          </div>
        </div>
      </div>

      <div className="content-with-header px-6 space-y-6">
        {waiting ?? (
          <>
            <Card className="glass-card">
              <CardContent className="p-6">
                <div className="flex items-center space-x-3 mb-4">
                  <div className="w-12 h-12 rounded-xl flex items-center justify-center" style={{ background: "var(--primary-fill)" }}>
                    <DollarSign size={24} className="text-white" aria-hidden />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold" style={{ color: "var(--text-primary)" }}>Your Balance</h2>
                    <p className="text-sm" style={{ color: "var(--text-secondary)" }}>Across all shared bills</p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="text-center px-2 py-4 rounded-xl" style={{ background: "var(--surface-secondary)" }}>
                    <Amount cents={owedToYouCents} size={1.5} color="var(--positive)" />
                    <div className="text-sm" style={{ color: "var(--text-secondary)" }}>You're Owed</div>
                  </div>
                  <div className="text-center px-2 py-4 rounded-xl" style={{ background: "var(--surface-secondary)" }}>
                    <Amount cents={youOweCents} size={1.5} color="var(--negative)" />
                    <div className="text-sm" style={{ color: "var(--text-secondary)" }}>You Owe</div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <BalanceBreakdown expenses={expenses} currentUserId={user!.id} members={householdQuery.data?.members ?? []} nameOf={nameOf} />

            <SegmentedTabs
              label="Show bills"
              value={activeTab}
              onChange={setActiveTab}
              tabs={[
                { value: "all", label: `All (${lists.all.length})` },
                { value: "unsettled", label: `Unsettled (${lists.unsettled.length})` },
                { value: "settled", label: `Settled (${lists.settled.length})` },
              ]}
            />

            {lists[activeTab].length === 0 ? (
              <Fleeting as={Card} className="glass-card">
                <CardContent className="p-8 text-center">
                  <DollarSign size={32} className="mx-auto mb-4" style={{ color: "var(--text-secondary)" }} aria-hidden />
                  <h2 className="text-lg font-semibold mb-2" style={{ color: "var(--text-primary)" }}>
                    {activeTab === "all" ? "No Expenses Yet" : `No ${activeTab} Expenses`}
                  </h2>
                  <p className="text-sm mb-4" style={{ color: "var(--text-secondary)" }}>
                    {activeTab === "all"
                      ? "Add a bill and split it with your household"
                      : activeTab === "settled"
                        ? "Bills move here once everyone has paid back"
                        : "Everyone has paid back their share"}
                  </p>
                  {activeTab === "all" && (
                    <button
                      onClick={() => setLocation("/add-expense")}
                      className="px-6 py-3 rounded-xl font-medium btn-animated text-white"
                      style={{ background: "var(--primary-fill)" }}
                    >
                      Create an Expense
                    </button>
                  )}
                </CardContent>
              </Fleeting>
            ) : (
              <div className="space-y-4">
                {lists[activeTab].map((expense) => (
                  <ExpenseCard
                    key={expense.id}
                    expense={expense}
                    nameOf={nameOf}
                    onSettle={settleMutation.mutate}
                    onStopRepeating={stopMutation.mutate}
                    onDelete={deleteMutation.mutate}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
