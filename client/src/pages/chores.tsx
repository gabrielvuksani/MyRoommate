import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Link } from "wouter";
import type { ChoreDetails, Sent } from "@shared/schema";
import { refresh } from "@/lib/live";
import { apiRequest } from "@/lib/queryClient";
import ChoreBoard from "@/components/chore-board";
import { waitingFor } from "@/components/load-state";
import { Card, CardContent } from "@/components/ui/card";

export default function Chores() {
  const [headerScrolled, setHeaderScrolled] = useState(false);

  useEffect(() => {
    window.scrollTo(0, 0);
    const handleScroll = () => setHeaderScrolled(window.scrollY > 20);
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const choresQuery = useQuery<Sent<ChoreDetails>[]>({ queryKey: ["/api/chores"] });
  const chores = choresQuery.data ?? [];
  const changeMutation = useMutation({
    mutationFn: ({ id, ...updates }: { id: string; status?: string; repeats?: null }) => apiRequest("PATCH", `/api/chores/${id}`, updates),
    onSettled: () => refresh("chores"), // also when someone else was first
  });
  const deleteMutation = useMutation({
    mutationFn: ({ id, repeats }: { id: string; repeats: boolean }) => apiRequest("DELETE", `/api/chores/${id}`, { repeats }),
    onSettled: () => refresh("chores"), // also when a newer one repeats by now
  });

  const counts = [
    { status: "todo", label: "To Do", color: "var(--primary)" },
    { status: "doing", label: "In Progress", color: "var(--caution)" },
    { status: "done", label: "Done", color: "var(--positive)" },
  ];

  return (
    <div className="page-container page-transition">
      <div className={`floating-header ${headerScrolled ? "scrolled" : ""}`}>
        <div className="page-header">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="page-title">Chores</h1>
              <p className="page-subtitle">Manage household tasks</p>
            </div>
            <Link
              href="/add-chore"
              aria-label="Add chore"
              className="w-12 h-12 bg-gradient-to-br from-blue-500 to-blue-600 rounded-2xl flex items-center justify-center shadow-lg btn-animated"
            >
              <Plus size={24} className="text-white" aria-hidden />
            </Link>
          </div>
        </div>
      </div>

      <div className="content-with-header px-6 space-y-6">
        {waitingFor("your chores", choresQuery) ?? (
          <>
            <div className="grid grid-cols-3 gap-4">
              {counts.map(({ status, label, color }) => (
                <Card key={status} className="glass-card">
                  <CardContent className="p-4 text-center">
                    <div className="text-2xl font-bold mb-1" style={{ color }}>
                      {chores.filter((chore) => chore.status === status).length}
                    </div>
                    <div className="text-sm" style={{ color: "var(--text-secondary)" }}>{label}</div>
                  </CardContent>
                </Card>
              ))}
            </div>
            <Card className="glass-card">
              <CardContent className="p-6">
                <h2 className="text-headline mb-4" style={{ color: "var(--text-primary)" }}>All Chores</h2>
                <ChoreBoard
                  chores={chores}
                  onChangeStatus={changeMutation.mutate}
                  onStopRepeating={(id) => changeMutation.mutate({ id, repeats: null })}
                  onDelete={deleteMutation.mutate}
                />
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
