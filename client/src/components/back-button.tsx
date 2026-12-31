import { ArrowLeft } from "lucide-react";
import { Link } from "wouter";

export default function BackButton({ to }: { to: string }) {
  return (
    <Link
      href={to}
      aria-label="Go back"
      className="w-11 h-11 shrink-0 rounded-full flex items-center justify-center btn-animated"
      style={{
        background: "linear-gradient(135deg, var(--surface-secondary) 0%, var(--surface) 100%)",
        color: "var(--text-primary)",
        border: "1px solid var(--border)",
        boxShadow: "0 2px 8px rgba(0,0,0,0.1), inset 0 1px 0 rgba(255,255,255,0.1)",
      }}
    >
      <ArrowLeft size={20} aria-hidden />
    </Link>
  );
}
