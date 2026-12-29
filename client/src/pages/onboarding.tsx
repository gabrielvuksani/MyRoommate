import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, CheckCircle, Home, Search, Users } from "lucide-react";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useHousehold } from "@/hooks/use-household";
import { deviceZone } from "@/lib/dates";
import { movedHome } from "@/lib/home";
import { refresh } from "@/lib/live";
import { formatShortName } from "@/lib/nameUtils";
import { apiRequest } from "@/lib/queryClient";
import BackButton from "@/components/back-button";
import { Confirm } from "@/components/confirm";
import { ErrorNote } from "@/components/error-note";
import { Field } from "@/components/field";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type Path = "create" | "join" | "browse";

const benefits = [
  { text: "Track chores and tasks", color: "from-emerald-400 to-emerald-500" },
  { text: "Split bills and expenses", color: "from-blue-400 to-blue-500" },
  { text: "Share calendar events", color: "from-purple-400 to-purple-500" },
  { text: "Chat with roommates", color: "from-pink-400 to-pink-500" },
];

const paths = [
  { path: "create", Icon: Home, title: "Create Household", text: "Start managing shared living", chosen: "from-emerald-700 to-cyan-700" },
  { path: "join", Icon: Users, title: "Join Household", text: "Connect with existing roommates", chosen: "from-emerald-700 to-cyan-700" },
  { path: "browse", Icon: Search, title: "Find Roommates", text: "Browse available listings", chosen: "from-purple-600 to-violet-600" },
] as const;

const mainButton =
  "flex-1 h-12 px-4 flex items-center justify-center text-white font-semibold rounded-2xl shadow-lg disabled:opacity-50 disabled:cursor-not-allowed";
const green = "bg-gradient-to-r from-emerald-700 to-cyan-700 shadow-emerald-500/25";

export default function Onboarding() {
  const [step, setStep] = useState(1);
  const [path, setPath] = useState<Path>("create");
  const [name, setName] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [, setLocation] = useLocation();
  const user = useAuth().user!;
  const home = useHousehold().data;
  const isLastOne = home?.members.length === 1;

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [step]);

  const moveMutation = useMutation({
    mutationFn: () => {
      const move = { home: home?.id ?? null, confirmDelete: isLastOne || undefined };
      return path === "create"
        ? apiRequest("POST", "/api/households", { name, timeZone: deviceZone(), ...move })
        : apiRequest("POST", "/api/households/join", { inviteCode, ...move });
    },
    onSuccess: () => {
      setLocation("/");
      return movedHome();
    },
    onError: () => refresh("members"), // They may have moved on another device, and then the question is a different one.
    meta: { inline: true },
  });
  const choose = (next: Path) => {
    setPath(next);
    moveMutation.reset();
  };

  const finish = (go?: () => void) => (
    <button type="button" onClick={go} disabled={moveMutation.isPending} className={`${mainButton} ${green}`}>
      {moveMutation.isPending ? "Setting up…" : path === "create" ? "Create Household" : "Join Household"}
    </button>
  );
  const back = (
    <button
      type="button"
      onClick={() => {
        setStep(step - 1);
        moveMutation.reset();
      }}
      className="flex-1 h-12 rounded-2xl font-semibold"
      style={{ background: "var(--surface-secondary)", color: "var(--text-primary)", border: "1px solid rgba(99, 102, 241, 0.3)" }}
    >
      Back
    </button>
  );

  return (
    <div className="min-h-screen page-container page-transition flex items-center justify-center p-6">
      <div className="w-full max-w-md">
        {step === 1 && (
          <Card className="glass-card text-center">
            <CardContent className="p-8">
              <div className="flex justify-start mb-4">
                <BackButton to="/" />
              </div>
              <div className="w-20 h-20 bg-gradient-to-br from-emerald-400 to-cyan-400 rounded-3xl flex items-center justify-center mx-auto mb-6 shadow-2xl shadow-emerald-500/25">
                <Home size={32} className="text-white" aria-hidden />
              </div>
              <h1 className="font-bold text-[22px] leading-tight mb-3 break-words" style={{ color: "var(--text-primary)" }}>
                Welcome to myRoommate, {formatShortName(user.firstName, user.email)}!
              </h1>
              <p className="text-base leading-relaxed mb-8" style={{ color: "var(--text-secondary)" }}>
                Set up your household, join one, or look for a room.
              </p>
              <ul className="space-y-4 mb-8">
                {benefits.map(({ text, color }) => (
                  <li key={text} className="flex items-center space-x-3 text-left">
                    <div className={`w-6 h-6 bg-gradient-to-br ${color} rounded-full flex items-center justify-center flex-shrink-0`}>
                      <CheckCircle size={14} className="text-white" aria-hidden />
                    </div>
                    <span className="text-sm font-medium" style={{ color: "var(--text-secondary)" }}>{text}</span>
                  </li>
                ))}
              </ul>
              <button type="button" onClick={() => setStep(2)} className={`w-full ${mainButton} ${green}`}>
                Get Started
                <ArrowRight size={16} className="ml-2" aria-hidden />
              </button>
            </CardContent>
          </Card>
        )}

        {step === 2 && (
          <Card className="glass-card">
            <CardContent className="p-8">
              <div className="text-center mb-8">
                <div className="w-20 h-20 bg-gradient-to-br from-purple-400 to-violet-500 rounded-3xl flex items-center justify-center mx-auto mb-6 shadow-2xl shadow-purple-500/25">
                  <Users size={32} className="text-white" aria-hidden />
                </div>
                <h1 className="font-bold text-[22px] leading-tight mb-3" style={{ color: "var(--text-primary)" }}>Choose Your Path</h1>
                <p className="text-base" style={{ color: "var(--text-secondary)" }}>What would you like to do next?</p>
              </div>

              <div className="space-y-6 mb-8">
                {paths.map((option) => {
                  const isChosen = option.path === path;
                  return (
                    <button
                      key={option.path}
                      type="button"
                      aria-pressed={isChosen}
                      onClick={() => choose(option.path)}
                      className={`w-full p-6 rounded-2xl flex items-center space-x-4 text-left ${isChosen ? `bg-gradient-to-br ${option.chosen} text-white shadow-lg` : ""}`}
                      style={isChosen ? undefined : { background: "var(--surface-secondary)", border: "1px solid var(--border)", color: "var(--text-primary)" }}
                    >
                      <option.Icon size={24} className="shrink-0" aria-hidden />
                      <span>
                        <span className="block font-semibold text-lg">{option.title}</span>
                        <span className="block text-sm">{option.text}</span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (path === "browse") setLocation("/roommates");
                  else setStep(3);
                }}
              >
                {path === "create" && (
                  <Field label="Household Name" className="mb-8">
                    {(field) => (
                      <Input {...field} required maxLength={255} placeholder="e.g. Maple Street House" value={name} onChange={(e) => setName(e.target.value)} className="h-14 rounded-xl" />
                    )}
                  </Field>
                )}
                {path === "join" && (
                  <div className="mb-8">
                    <Field label="Invite Code">
                      {(field) => (
                        <Input
                          {...field}
                          required
                          placeholder="8 characters"
                          autoComplete="off"
                          autoCapitalize="characters"
                          spellCheck={false}
                          maxLength={8}
                          value={inviteCode}
                          onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                          className="h-14 rounded-xl text-center tracking-wider font-mono text-lg"
                        />
                      )}
                    </Field>
                    <p className="text-xs mt-3 text-center" style={{ color: "var(--text-secondary)" }}>
                      Ask your roommate for the household invite code
                    </p>
                  </div>
                )}
                <div className="flex gap-3">
                  {back}
                  <button
                    type="submit"
                    disabled={(path === "create" && !name.trim()) || (path === "join" && inviteCode.length !== 8)}
                    className={`${mainButton} ${path === "browse" ? "bg-gradient-to-r from-purple-600 to-violet-600" : green}`}
                  >
                    {path === "browse" ? "Browse Rooms" : "Continue"}
                  </button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {step === 3 && (
          <Card className="glass-card text-center">
            <CardContent className="p-8">
              <div className="w-20 h-20 bg-gradient-to-br from-emerald-400 to-green-500 rounded-3xl flex items-center justify-center mx-auto mb-6 shadow-2xl shadow-emerald-500/25">
                <CheckCircle size={32} className="text-white" aria-hidden />
              </div>
              <h1 className="font-bold text-[22px] leading-tight mb-3" style={{ color: "var(--text-primary)" }}>Ready to Go!</h1>
              <p className="text-base leading-relaxed mb-8 break-words" style={{ color: "var(--text-secondary)" }}>
                {path === "create" ? (
                  <>
                    You're about to create “<strong style={{ color: "var(--text-primary)" }}>{name}</strong>”. You'll get an
                    invite code to share with your roommates.
                  </>
                ) : (
                  <>
                    You're about to join a household using code{" "}
                    <strong style={{ color: "var(--text-primary)" }} className="font-mono tracking-wider">{inviteCode}</strong>.
                  </>
                )}
              </p>
              {moveMutation.isError && (
                <div className="mb-6 text-left">
                  <ErrorNote>{moveMutation.error.message}</ErrorNote>
                </div>
              )}
              <div className="flex gap-3">
                {back}
                {home ? (
                  <Confirm
                    trigger={finish()}
                    title={`Leave “${home.name}”?`}
                    description={
                      isLastOne
                        ? "You are the last one there. This deletes the household and everything in it."
                        : "You can live in one household at a time, so this moves you out of the other one."
                    }
                    action={isLastOne ? "Delete and move" : "Leave and move"}
                    onConfirm={() => moveMutation.mutate()}
                  />
                ) : (
                  finish(() => moveMutation.mutate())
                )}
              </div>
            </CardContent>
          </Card>
        )}

        <div aria-hidden className="flex justify-center mt-8 space-x-3">
          {[1, 2, 3].map((dot) => (
            <div
              key={dot}
              className={`h-2 rounded-full transition-all duration-300 ${
                dot === step ? "w-8 bg-gradient-to-r from-emerald-500 to-cyan-500" : "w-2 bg-gray-400 dark:bg-gray-500"
              }`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
