import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import type { PushKind } from "@shared/rules";
import { BusyButton, Fleeting } from "@/lib/focus";
import { canNotify, chooseKinds, savedChoice, sendTest, turnOff, turnOn, type NotificationChoice } from "@/lib/notifications";
import { waitingFor } from "@/components/load-state";
import { Switch } from "@/components/ui/switch";

const kinds: { kind: PushKind; name: string; text: string }[] = [
  { kind: "message", name: "Messages", text: "New messages from roommates" },
  { kind: "chore", name: "Chores", text: "New and finished chores, and reminders" },
  { kind: "expense", name: "Expenses", text: "New expenses and bill splits" },
  { kind: "calendar", name: "Calendar", text: "New events and reminders" },
  { kind: "household", name: "Household", text: "Important household updates" },
];

const primaryText = { color: "var(--text-primary)" };
const secondaryText = { color: "var(--text-secondary)" };

export function NotificationSettings({ userId }: { userId: string }) {
  const [choice, setChoice] = useState(() => savedChoice(userId));
  const [permission, setPermission] = useState(() => (canNotify() ? Notification.permission : "denied"));
  const serverQuery = useQuery<{ publicKey: string | null }>({ queryKey: ["/api/push/public-key"], enabled: canNotify() });

  // It can be changed in the browser's own settings while this page is open.
  const checkPermission = () => canNotify() && setPermission(Notification.permission);
  useEffect(() => {
    window.addEventListener("focus", checkPermission);
    return () => window.removeEventListener("focus", checkPermission);
  }, []);

  const changeMutation = useMutation({
    mutationFn: (next: () => Promise<NotificationChoice>) => next(),
    onSuccess: setChoice,
    onSettled: checkPermission,
  });
  const testMutation = useMutation({ mutationFn: sendTest });
  const change = (next: () => Promise<NotificationChoice>) => changeMutation.isPending || changeMutation.mutate(next);

  if (!canNotify()) {
    return <p style={secondaryText}>This browser cannot get notifications. On an iPhone or iPad, add the app to your Home Screen and open it from there.</p>;
  }
  const waiting = waitingFor("the notification settings", serverQuery);
  if (waiting) return waiting;
  if (!serverQuery.data!.publicKey) return <p style={secondaryText}>This server does not send notifications.</p>;
  if (permission === "denied") {
    return <p style={secondaryText}>Notifications are blocked for this site. Allow them in your browser's settings, then come back here.</p>;
  }

  const isOn = choice.on && permission === "granted";
  return (
    // Goes when the browser is told to block them.
    <Fleeting className="space-y-2">
      <label className="min-h-11 flex items-center justify-between gap-4 cursor-pointer">
        <span>
          <span className="block font-medium" style={primaryText}>Notifications on this device</span>
          <span className="block text-xs" style={secondaryText}>They arrive even when the app is closed</span>
        </span>
        <Switch
          checked={isOn}
          aria-disabled={changeMutation.isPending}
          onCheckedChange={(on) => change(() => (on ? turnOn(userId) : turnOff(userId)))}
        />
      </label>

      {isOn && (
        <Fleeting className="space-y-2">
          <div className="pt-2 border-t" style={{ borderColor: "var(--border-strong)" }}>
            {kinds.map(({ kind, name, text }) => (
              <label key={kind} className="min-h-14 flex items-center justify-between gap-4 cursor-pointer">
                <span>
                  <span className="block text-sm font-medium" style={primaryText}>{name}</span>
                  <span className="block text-xs" style={secondaryText}>{text}</span>
                </span>
                <Switch
                  checked={choice.kinds.includes(kind)}
                  aria-disabled={changeMutation.isPending}
                  onCheckedChange={(wanted) =>
                    change(() =>
                      chooseKinds(userId, wanted ? [...choice.kinds, kind] : choice.kinds.filter((other) => other !== kind)),
                    )
                  }
                />
              </label>
            ))}
          </div>
          <BusyButton
            onClick={() => testMutation.mutate()}
            isBusy={testMutation.isPending}
            className="w-full min-h-12 bg-purple-600 text-white rounded-xl font-semibold flex items-center justify-center gap-2 aria-disabled:opacity-60"
          >
            <Bell size={20} aria-hidden />
            {testMutation.isPending ? "Sending…" : "Test Notifications"}
          </BusyButton>
          {testMutation.isSuccess && (
            <p role="status" className="text-sm" style={secondaryText}>
              The test is on its way. If nothing shows up, check that your device allows notifications from this browser.
            </p>
          )}
        </Fleeting>
      )}
    </Fleeting>
  );
}
