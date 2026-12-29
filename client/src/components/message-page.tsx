import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";

/** A whole page that only says something, with a way home. A normal link, so it starts the app afresh. */
export function MessagePage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <Card className="glass-card w-full max-w-md">
        <CardContent className="p-8 text-center">
          <h1 className="text-xl font-bold mb-2" style={{ color: "var(--text-primary)" }}>{title}</h1>
          <p className="text-sm mb-6" style={{ color: "var(--text-secondary)" }}>{children}</p>
          <a
            href="/"
            className="inline-flex items-center justify-center px-6 py-3 rounded-xl font-medium btn-animated text-white"
            style={{ background: "var(--primary-fill)" }}
          >
            Go to the start page
          </a>
        </CardContent>
      </Card>
    </div>
  );
}
