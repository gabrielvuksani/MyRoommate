import { useEffect, useState, type ReactNode } from "react";
import { useMutation, type UseMutationResult } from "@tanstack/react-query";
import { Bell, Check, Copy, Edit3, LogOut, Moon, RefreshCw, Sun, Trash2, UserMinus } from "lucide-react";
import { useLocation } from "wouter";
import { showMoney, toCents } from "@shared/money";
import type { HouseholdDetails, Sent } from "@shared/schema";
import { useAuth } from "@/hooks/use-auth";
import { useHousehold } from "@/hooks/use-household";
import { refresh } from "@/lib/live";
import { formatShortName } from "@/lib/nameUtils";
import { notice } from "@/lib/notice";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useTheme } from "@/lib/ThemeProvider";
import { zoneChoice } from "@/lib/time-zones";
import BackButton from "@/components/back-button";
import { Confirm } from "@/components/confirm";
import { DeleteAccount } from "@/components/delete-account";
import { ErrorNote } from "@/components/error-note";
import { Field } from "@/components/field";
import { NotificationSettings } from "@/components/notification-settings";
import { ProfileAvatar, QuickAvatar } from "@/components/ProfileAvatar";
import { TimeZoneDialog } from "@/components/time-zone-dialog";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

const primaryText = { color: "var(--text-primary)" };
const secondaryText = { color: "var(--text-secondary)" };
const roundButton = "w-11 h-11 shrink-0 rounded-full flex items-center justify-center";
const wideButton = "w-full min-h-12 px-4 text-white rounded-xl font-semibold flex items-center justify-center gap-2 disabled:opacity-60";

export default function Profile() {
  const { logoutMutation } = useAuth();
  const user = useAuth().user!;
  const household = useHousehold().data;
  const [headerScrolled, setHeaderScrolled] = useState(false);

  useEffect(() => {
    window.scrollTo(0, 0);
    const handleScroll = () => setHeaderScrolled(window.scrollY > 20);
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const nameMutation = useMutation({
    mutationFn: ([firstName, lastName]: string[]) => apiRequest("PATCH", "/api/user", { firstName, lastName }),
    onSuccess: () => refresh("members"),
    meta: { inline: true },
  });

  const reload = async () => {
    // The saved copy of the app goes, the choices made on this device stay.
    if ("caches" in window) for (const name of await caches.keys()) await caches.delete(name);
    window.location.reload();
  };

  return (
    <div className="page-container page-transition">
      <div className={`floating-header ${headerScrolled ? "scrolled" : ""}`}>
        <div className="page-header">
          <div className="flex items-center space-x-4">
            <BackButton to="/" />
            <div>
              <h1 className="page-title">Settings</h1>
              <p className="page-subtitle">Manage account & app settings</p>
            </div>
          </div>
        </div>
      </div>

      <div className="content-with-header px-6 space-y-6">
        {/* The photo menu sticks out of this card. */}
        <Section className="!overflow-visible z-10">
          <div className="flex items-center gap-5">
            <ProfileAvatar user={user} />
            <div className="flex-1 min-w-0">
              <h2 className="text-2xl font-bold break-words" style={primaryText}>
                {[user.firstName, user.lastName].filter(Boolean).join(" ") || user.email.split("@")[0]}
              </h2>
              <p className="text-sm [overflow-wrap:anywhere]" style={secondaryText}>{user.email}</p>
            </div>
            <EditDialog
              label="Edit your name"
              title="Edit Name"
              fields={[["First name", user.firstName ?? ""], ["Last name", user.lastName ?? ""]]}
              mutation={nameMutation}
            />
          </div>
          <Appearance />
          <p className="pt-6 mt-6 flex justify-between text-sm" style={{ ...secondaryText, borderTop: "1px solid var(--border-strong)" }}>
            <span>Member since</span>
            <span style={primaryText}>{new Date(user.createdAt).toLocaleDateString()}</span>
          </p>
        </Section>

        <Section title="Notifications" icon={<Bell className="w-5 h-5" style={secondaryText} aria-hidden />}>
          <NotificationSettings userId={user.id} />
        </Section>

        {household && <HouseholdSettings household={household} userId={user.id} />}

        <Section title="Troubleshooting">
          <button type="button" onClick={reload} className={`${wideButton} bg-blue-600`}>
            <RefreshCw size={20} aria-hidden />
            Refresh app
          </button>
        </Section>

        <Section>
          <button type="button" onClick={() => logoutMutation.mutate()} disabled={logoutMutation.isPending} className={`${wideButton} bg-red-700`}>
            <LogOut size={20} aria-hidden />
            {logoutMutation.isPending ? "Signing out…" : "Sign Out"}
          </button>
          <DeleteAccount />
        </Section>
      </div>
    </div>
  );
}

function Section({ title, icon, className = "", children }: { title?: string; icon?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <Card className={`glass-card ${className}`}>
      <CardContent className="p-6">
        {title && (
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-semibold" style={primaryText}>{title}</h2>
            {icon}
          </div>
        )}
        {children}
      </CardContent>
    </Card>
  );
}

const themes = [
  { value: "auto", label: "Auto", look: "bg-gradient-to-r from-orange-400 to-blue-500", icon: null },
  { value: "light", label: "Light", look: "bg-gradient-to-br from-yellow-400 to-orange-500", icon: <Sun size={16} className="text-white" aria-hidden /> },
  { value: "dark", label: "Dark", look: "bg-gradient-to-br from-slate-700 to-slate-900", icon: <Moon size={16} className="text-slate-300" aria-hidden /> },
] as const;

function Appearance() {
  const { theme, effectiveTheme, setTheme } = useTheme();
  return (
    <div className="pt-6 mt-6" style={{ borderTop: "1px solid var(--border-strong)" }}>
      <h3 className="text-sm font-medium mb-4" style={secondaryText}>Appearance</h3>
      <div role="group" aria-label="Appearance" className="grid grid-cols-3 gap-3">
        {themes.map(({ value, label, look, icon }) => (
          <button
            key={value}
            type="button"
            onClick={() => setTheme(value)}
            aria-pressed={theme === value}
            className="h-20 rounded-2xl text-xs font-semibold flex flex-col items-center justify-center gap-2"
            style={theme === value ? { background: "var(--primary-fill)", color: "#ffffff" } : { background: "var(--surface-secondary)", ...primaryText }}
          >
            <span className={`w-7 h-7 rounded-full flex items-center justify-center ${look}`}>{icon}</span>
            {label}
          </button>
        ))}
      </div>
      <p className="text-xs mt-3" style={secondaryText}>
        {theme === "auto" ? `Following system (currently ${effectiveTheme})` : `Using ${theme} mode`}
      </p>
    </div>
  );
}

interface EditDialogProps {
  label: string;
  title: string;
  /** The name of each field and what is in it now. */
  fields: [name: string, value: string][];
  mutation: UseMutationResult<unknown, Error, string[]>;
}

function EditDialog({ label, title, fields, mutation }: EditDialogProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [values, setValues] = useState<string[]>([]);
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        setIsOpen(open);
        setValues(fields.map(([, value]) => value));
        mutation.reset();
      }}
    >
      <DialogTrigger aria-label={label} className={roundButton} style={{ background: "var(--surface-secondary)", ...secondaryText }}>
        <Edit3 size={16} aria-hidden />
      </DialogTrigger>
      <DialogContent aria-describedby={undefined} className="p-6">
        <DialogHeader className="text-left mb-6">
          <DialogTitle className="text-xl font-bold" style={primaryText}>{title}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            mutation.mutate(values, { onSuccess: () => setIsOpen(false) });
          }}
        >
          {fields.map(([name], index) => (
            <Field key={name} label={name}>
              {(field) => (
                <Input
                  {...field}
                  required
                  value={values[index] ?? ""}
                  onChange={(event) => setValues(values.map((value, i) => (i === index ? event.target.value : value)))}
                  className="h-12 rounded-xl text-base"
                />
              )}
            </Field>
          ))}
          {mutation.isError && <ErrorNote>{mutation.error.message}</ErrorNote>}
          <button type="submit" disabled={mutation.isPending || values.some((value) => !value.trim())} className={wideButton} style={{ background: "var(--primary-fill)" }}>
            {mutation.isPending ? "Saving…" : "Save Changes"}
          </button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function HouseholdSettings({ household, userId }: { household: Sent<HouseholdDetails>; userId: string }) {
  const [, setLocation] = useLocation();
  const [isCopied, setIsCopied] = useState(false);
  const { members, timeZone } = household;
  const { city, name: zoneName } = zoneChoice(timeZone);
  const isAdmin = members.some((member) => member.userId === userId && member.role === "admin");
  const isLastOne = members.length === 1;

  const renameMutation = useMutation({
    mutationFn: ([name]: string[]) => apiRequest("PATCH", "/api/households/current", { name }),
    onSuccess: () => refresh("members"),
    meta: { inline: true },
  });
  const removeMutation = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/households/members/${id}`),
    onSuccess: () => refresh("members"),
  });
  const goHome = async () => {
    setLocation("/");
    await queryClient.invalidateQueries();
  };
  const leaveMutation = useMutation({
    mutationFn: () => apiRequest("POST", "/api/households/leave", { confirmDelete: isLastOne || undefined }),
    onSuccess: goHome,
  });
  const deleteMutation = useMutation({
    mutationFn: () => apiRequest("DELETE", "/api/households/current"),
    onSuccess: goHome,
  });

  const copyInviteCode = async () => {
    try {
      await navigator.clipboard.writeText(household.inviteCode);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    } catch {
      notice.show(`The code could not be copied. It is ${household.inviteCode}.`);
    }
  };

  const row = { borderBottom: "1px solid var(--border-strong)" };
  return (
    <Section title="Household Information">
      <div className="flex justify-between items-center gap-3 py-2" style={row}>
        <span style={secondaryText}>Name</span>
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold break-words min-w-0" style={primaryText}>{household.name}</span>
          <EditDialog label="Edit household name" title="Edit Household Name" fields={[["Household name", household.name]]} mutation={renameMutation} />
        </div>
      </div>
      <div className="flex justify-between items-center gap-3 py-2" style={row}>
        <span style={secondaryText}>Invite Code</span>
        <div className="flex items-center gap-2">
          <span className="font-mono text-sm px-2 py-1 rounded" style={{ ...primaryText, background: "var(--surface-secondary)" }}>{household.inviteCode}</span>
          <button type="button" onClick={copyInviteCode} aria-label="Copy invite code" className={roundButton} style={{ background: "var(--surface-secondary)", ...secondaryText }}>
            {isCopied ? <Check size={16} style={{ color: "var(--positive)" }} aria-hidden /> : <Copy size={16} aria-hidden />}
          </button>
          <span role="status" className="sr-only">{isCopied && "Copied"}</span>
        </div>
      </div>
      <div className="flex justify-between items-center gap-3 py-2" style={row}>
        <span style={secondaryText}>Time Zone</span>
        <div className="flex items-center gap-2 min-w-0 min-h-11">
          <p className="text-right min-w-0">
            <span className="block font-semibold break-words" style={primaryText}>{city}</span>
            <span className="block text-sm" style={secondaryText}>{zoneName}</span>
          </p>
          {isAdmin && <TimeZoneDialog zone={timeZone} className={roundButton} />}
        </div>
      </div>
      {household.rentAmount && (
        <p className="flex justify-between py-3" style={{ ...row, ...secondaryText }}>
          Monthly Rent <span style={primaryText}>{showMoney(toCents(household.rentAmount))}</span>
        </p>
      )}
      {household.rentDueDay && (
        <p className="flex justify-between py-3" style={{ ...row, ...secondaryText }}>
          Rent Due Day <span style={primaryText}>{household.rentDueDay}</span>
        </p>
      )}

      <ul>
        {members.map((member) => {
          const name = formatShortName(member.user.firstName, null, member.user.email);
          return (
            <li key={member.id} className="flex items-center gap-3 py-3" style={row}>
              <QuickAvatar user={member.user} size="md" />
              <div className="flex-1 min-w-0">
                <p className="font-medium break-words" style={primaryText}>
                  {[member.user.firstName, member.user.lastName].filter(Boolean).join(" ") || name}
                  {member.userId === userId && " (you)"}
                </p>
                <p className="text-sm" style={secondaryText}>{member.role === "admin" ? "Admin" : "Member"}</p>
              </div>
              {isAdmin && member.userId !== userId && (
                <Confirm
                  trigger={
                    <button
                      type="button"
                      aria-label={`Remove ${name}`}
                      className="w-11 h-11 shrink-0 rounded-xl flex items-center justify-center"
                      style={{ color: "var(--negative)", border: "1px solid var(--border-strong)" }}
                    >
                      <UserMinus size={18} aria-hidden />
                    </button>
                  }
                  title={`Remove ${name} from “${household.name}”?`}
                  description="They lose access straight away and the invite code changes. What they still owe stays on your bills."
                  action={`Remove ${name}`}
                  onConfirm={() => removeMutation.mutate(member.userId)}
                />
              )}
            </li>
          );
        })}
      </ul>

      <div className="space-y-3 pt-4">
        <Confirm
          trigger={
            <button type="button" disabled={leaveMutation.isPending} className={`${wideButton} bg-orange-700`}>
              <UserMinus size={20} aria-hidden />
              {leaveMutation.isPending ? "Leaving…" : "Leave Household"}
            </button>
          }
          title={`Leave “${household.name}”?`}
          description={
            isLastOne
              ? "This deletes the household and everything in it."
              : `You lose access to its bills, chores and chat, and the invite code changes.${isAdmin ? " Whoever has lived there longest becomes the admin." : ""}`
          }
          action={isLastOne ? "Leave and delete" : "Leave"}
          onConfirm={() => leaveMutation.mutate()}
        />
        {isAdmin && !isLastOne && (
          <Confirm
            trigger={
              <button type="button" disabled={deleteMutation.isPending} className={`${wideButton} bg-red-700`}>
                <Trash2 size={20} aria-hidden />
                {deleteMutation.isPending ? "Deleting…" : "Delete All Household Data"}
              </button>
            }
            title={`Delete “${household.name}”?`}
            description="Its bills, chores, events and chat are deleted for everyone, and everyone has to find a new household. Room listings stay."
            action="Delete everything"
            onConfirm={() => deleteMutation.mutate()}
          />
        )}
      </div>
    </Section>
  );
}
