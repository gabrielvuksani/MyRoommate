import { useQuery } from "@tanstack/react-query";
import type { PushKind } from "@shared/rules";
import { canNotify, savedChoice } from "@/lib/notifications";
import { useAuth } from "./use-auth";

/** Why a reminder would not show up on this device. Null when it would, or when nobody can tell yet. */
export function useReminderProblem(kind: PushKind): string | null {
  const user = useAuth().user!;
  const { data: server } = useQuery<{ publicKey: string | null }>({ queryKey: ["/api/push/public-key"] });
  if (!server) return null;
  if (!server.publicKey) return "This server does not send notifications, so reminders will not arrive.";
  const { on, kinds } = savedChoice(user.id);
  const arrives = canNotify() && Notification.permission === "granted" && on && kinds.includes(kind);
  return arrives ? null : "Turn on notifications in Settings to get reminders.";
}
