import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

interface FormSectionProps {
  Icon: LucideIcon;
  /** Tailwind gradient colours behind the icon. */
  color: string;
  title: string;
  text: string;
  children: ReactNode;
}

/** One card of a long form. */
export function FormSection({ Icon, color, title, text, children }: FormSectionProps) {
  return (
    <Card className="glass-card">
      <CardContent className="p-6 space-y-4">
        <div className="flex items-center space-x-3 mb-6">
          <div className={`w-10 h-10 shrink-0 bg-gradient-to-r ${color} rounded-xl flex items-center justify-center`}>
            <Icon size={20} className="text-white" aria-hidden />
          </div>
          <div>
            <h2 className="text-lg font-semibold" style={{ color: "var(--text-primary)" }}>{title}</h2>
            <p className="text-sm" style={{ color: "var(--text-secondary)" }}>{text}</p>
          </div>
        </div>
        {children}
      </CardContent>
    </Card>
  );
}
