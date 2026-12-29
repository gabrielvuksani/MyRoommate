import type { MessageDetails, Sent } from "@shared/schema";
import { formatDisplayName } from "@/lib/nameUtils";
import { QuickAvatar } from "./ProfileAvatar";

/** Only the time for today, and the day as well for anything older. */
function sentAt(value: string) {
  const date = new Date(value);
  const time = { hour: "numeric", minute: "2-digit" } as const;
  if (date.toDateString() === new Date().toDateString()) return date.toLocaleTimeString("en-US", time);
  return date.toLocaleString("en-US", { month: "short", day: "numeric", ...time });
}

export default function MessageBubble({ message, isOwn }: { message: Sent<MessageDetails>; isOwn: boolean }) {
  const { user } = message;
  return (
    <div className={`flex mb-4 animate-fade-in ${isOwn ? "justify-end" : "justify-start"}`}>
      <div className={`flex flex-col max-w-[80%] ${isOwn ? "items-end" : "items-start"}`}>
        <div className={`flex items-center gap-3 mb-2 ${isOwn ? "flex-row-reverse" : ""}`}>
          <QuickAvatar user={user} size="sm" className="shadow-lg" />
          <span className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>
            {formatDisplayName(user.firstName, user.lastName, user.email?.split("@")[0])}
          </span>
          <span className="text-xs font-medium" style={{ color: "var(--text-tertiary)" }}>{sentAt(message.createdAt)}</span>
        </div>
        <p
          className="max-w-full px-[18px] py-[14px] font-medium leading-relaxed whitespace-pre-wrap break-words"
          style={
            isOwn
              ? {
                  background: "linear-gradient(135deg, #047857 0%, #0e7490 100%)",
                  color: "#ffffff",
                  borderRadius: "24px 24px 6px 24px",
                  boxShadow: "0 8px 32px rgba(16, 185, 129, 0.25), 0 2px 8px rgba(0, 0, 0, 0.1)",
                }
              : {
                  background: "var(--surface-overlay)",
                  color: "var(--text-primary)",
                  border: "1px solid var(--border-strong)",
                  borderRadius: "24px 24px 24px 6px",
                  boxShadow: "0 8px 32px rgba(0, 0, 0, 0.08), 0 2px 8px rgba(0, 0, 0, 0.04)",
                }
          }
        >
          {message.content}
        </p>
      </div>
    </div>
  );
}
