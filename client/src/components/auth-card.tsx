import { useEffect, useRef, useState, type ReactNode } from "react";
import { Eye, EyeOff, Home, User } from "lucide-react";
import { isKeyboardOpen } from "@/hooks/use-keyboard";
import { BusyButton } from "@/lib/focus";
import { SubmitError } from "@/components/error-note";
import { Card, CardContent } from "@/components/ui/card";

interface AuthCardProps {
  title: string;
  text: string;
  children: ReactNode;
}

/** The page around signing in, signing up and choosing a new password. */
export function AuthCard({ title, text, children }: AuthCardProps) {
  return (
    // On a wide screen the page goes on beside the column, so colours of its own would look like a loose band.
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50 dark:from-slate-900 dark:via-slate-800 dark:to-slate-900 sm:bg-none">
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="w-full max-w-md space-y-8">
          <div className="text-center">
            <div className="w-20 h-20 mx-auto mb-6 bg-gradient-to-br from-emerald-400 to-cyan-400 rounded-3xl flex items-center justify-center shadow-2xl shadow-emerald-500/25">
              <Home size={32} className="text-white" aria-hidden />
            </div>
            <h1 className="text-3xl font-bold text-[#1a1a1a] dark:text-white mb-3">myRoommate</h1>
          </div>

          <Card className="glass-card">
            <CardContent className="p-6">
              <div className="flex items-center space-x-3 mb-6">
                <div className="w-10 h-10 shrink-0 bg-gradient-to-r from-emerald-400 to-cyan-400 rounded-xl flex items-center justify-center">
                  <User className="w-5 h-5 text-white" aria-hidden />
                </div>
                <div>
                  <h2 className="text-lg font-semibold" style={{ color: "var(--text-primary)" }}>{title}</h2>
                  <p className="text-sm" style={{ color: "var(--text-secondary)" }}>{text}</p>
                </div>
              </div>
              {children}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

interface AuthSubmitProps {
  label: string;
  mutation: { isPending: boolean; error: Error | null };
  disabled?: boolean;
}

/** The end of each of these forms: its button, and right above that why it did not work. */
export function AuthSubmit({ label, mutation: { isPending, error }, disabled }: AuthSubmitProps) {
  const button = useRef<HTMLButtonElement>(null);
  // On a phone that closes the keyboard, which would cover the answer.
  useEffect(() => {
    if (isPending && isKeyboardOpen()) button.current!.focus({ preventScroll: true });
  }, [isPending]);
  return (
    <>
      <SubmitError error={error} className="!mt-6" />
      <BusyButton
        ref={button}
        type="submit"
        isBusy={isPending || !!disabled}
        className={`w-full ${error ? "!mt-4" : "!mt-8"} py-4 px-6 bg-gradient-to-r from-emerald-700 to-cyan-700 text-white rounded-2xl font-semibold text-lg hover:shadow-lg aria-disabled:opacity-60 aria-disabled:cursor-not-allowed`}
      >
        {isPending ? "Please wait…" : label}
      </BusyButton>
    </>
  );
}
/** A link under the form. Tall enough to touch. */
export const authLink = "inline-flex items-center text-sm font-semibold rounded-lg px-3 min-h-11";

/** Room for the button that shows the password. */
export const passwordStyle = { paddingRight: 52 };

/** Puts a button in a password field to show what was typed. */
export function PasswordInput({ children }: { children: (type: "text" | "password") => ReactNode }) {
  const [isShown, setIsShown] = useState(false);
  return (
    <div className="relative">
      {children(isShown ? "text" : "password")}
      <button
        type="button"
        onClick={() => setIsShown(!isShown)}
        aria-label={isShown ? "Hide password" : "Show password"}
        className="absolute right-1 top-[30px] w-11 h-11 flex items-center justify-center rounded-lg"
        style={{ color: "var(--text-tertiary)" }}
      >
        {isShown ? <EyeOff className="w-5 h-5" aria-hidden /> : <Eye className="w-5 h-5" aria-hidden />}
      </button>
    </div>
  );
}
