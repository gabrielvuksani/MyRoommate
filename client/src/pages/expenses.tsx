import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { DollarSign, Plus } from "lucide-react";
import { useLocation } from "wouter";
import type { ExpenseDetails, Sent } from "@shared/schema";
import { isSettled, showMoney, totalsFor } from "@shared/money";
import { refresh } from "@/lib/live";
import { apiRequest } from "@/lib/queryClient";
import ExpenseCard from "@/components/expense-card";
import BalanceBreakdown from "@/components/balance-breakdown";
import { SegmentedTabs } from "@/components/segmented-tabs";
import { waitingFor } from "@/components/load-state";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import { useHousehold } from "@/hooks/use-household";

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
    mutationFn: ({ id, repeats }: { id: string; repeats: boolean }) => apiRequest("DELETE", `/api/expenses/${id}`, { repeats }),
    onSettled: () => refresh("bills"), // also when a newer bill repeats by now
  });
  const stopMutation = useMutation({
    mutationFn: (id: string) => apiRequest("PATCH", `/api/expenses/${id}`, { repeats: null }),
    onSettled: () => refresh("bills"), // also when a newer bill repeats by now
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
                <div className="grid grid-cols-2 gap-4">
                  <div className="text-center p-4 rounded-xl" style={{ background: "var(--surface-secondary)" }}>
                    <div className="text-2xl font-bold" style={{ color: "var(--positive)" }}>{showMoney(owedToYouCents)}</div>
                    <div className="text-sm" style={{ color: "var(--text-secondary)" }}>You're Owed</div>
                  </div>
                  <div className="text-center p-4 rounded-xl" style={{ background: "var(--surface-secondary)" }}>
                    <div className="text-2xl font-bold" style={{ color: "var(--negative)" }}>{showMoney(youOweCents)}</div>
                    <div className="text-sm" style={{ color: "var(--text-secondary)" }}>You Owe</div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <BalanceBreakdown expenses={expenses} currentUserId={user!.id} members={householdQuery.data?.members ?? []} />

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
              <Card className="glass-card">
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
              </Card>
            ) : (
              <div className="space-y-4">
                {lists[activeTab].map((expense) => (
                  <ExpenseCard
                    key={expense.id}
                    expense={expense}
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
