import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { CloudOff } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Fleeting } from "@/lib/focus";

export function Loading() {
  return (
    <div role="status" className="flex justify-center py-16">
      <div className="w-8 h-8 border-2 rounded-full animate-spin" style={{ borderColor: "var(--primary) transparent var(--primary) var(--primary)" }} />
      <span className="sr-only">Loading</span>
    </div>
  );
}

export function LoadFailed({ what, error, onRetry }: { what: string; error: Error | null; onRetry: () => void }) {
  return (
    <Fleeting as={Card} className="glass-card" role="alert">
      <CardContent className="p-8 text-center">
        <CloudOff size={32} className="mx-auto mb-4" style={{ color: "var(--text-secondary)" }} aria-hidden />
        <h2 className="text-lg font-semibold mb-2" style={{ color: "var(--text-primary)" }}>
          Could not load {what}
        </h2>
        <p className="text-sm mb-6" style={{ color: "var(--text-secondary)" }}>
          {error?.message}
        </p>
        <button
          onClick={onRetry}
          className="px-6 py-3 rounded-xl font-medium btn-animated text-white"
          style={{ background: "var(--primary-fill)" }}
        >
          Try again
        </button>
      </CardContent>
    </Fleeting>
  );
}

/**
 * What to show while some of the answers a screen needs are missing: loading or
 * failed. Null once there is something to show, even if a later refresh fails.
 */
export function waitingFor(what: string, ...queries: UseQueryResult[]): ReactNode {
  const missing = queries.filter((query) => query.data === undefined);
  if (missing.length === 0) return null;
  const failed = missing.filter((query) => query.isError);
  if (failed.length === 0) return <Loading />;
  return <LoadFailed what={what} error={failed[0].error} onRetry={() => failed.forEach((query) => void query.refetch())} />;
}
