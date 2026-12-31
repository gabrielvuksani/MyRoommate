import { useEffect, useState, type FormEvent } from "react";
import { Link } from "wouter";
import { newPassword } from "@shared/rules";
import { usePasswordReset } from "@/hooks/use-auth";
import { AuthCard, authLink, AuthSubmit, PasswordInput, passwordStyle } from "@/components/auth-card";
import { Field, focusFirstProblem } from "@/components/field";

/** What follows the # in the link from the email. Browsers never send that part anywhere. */
const readToken = () => window.location.hash.slice(1);

export default function ResetPassword() {
  const resetMutation = usePasswordReset();
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState("");
  const [hasToken, setHasToken] = useState(() => readToken() !== "");

  useEffect(() => {
    window.scrollTo(0, 0);
    // A newer link can be opened while this page is still there.
    const handleHash = () => {
      setHasToken(readToken() !== "");
      resetMutation.reset();
    };
    window.addEventListener("hashchange", handleHash);
    return () => window.removeEventListener("hashchange", handleHash);
  }, []);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const found = newPassword.safeParse(password).error?.issues[0].message ?? "";
    setProblem(found);
    if (found) focusFirstProblem();
    else resetMutation.mutate({ token: readToken(), password });
  };

  return (
    <AuthCard title="Choose a New Password" text="This signs you out everywhere else">
      {hasToken ? (
        <form onSubmit={handleSubmit} noValidate>
          <PasswordInput>
            {(type) => (
              <Field label="New Password *" error={problem} hint="At least 8 characters">
                {(field) => (
                  <input
                    {...field}
                    type={type}
                    required
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      setProblem("");
                    }}
                    className="input-modern w-full h-12"
                    style={passwordStyle}
                  />
                )}
              </Field>
            )}
          </PasswordInput>
          <AuthSubmit label="Save and sign in" mutation={resetMutation} />
        </form>
      ) : (
        <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
          Part of the link is missing. Open it from the email again, or ask for a new one.
        </p>
      )}
      <div className="mt-6 text-center">
        <Link href="/forgot-password" className={authLink} style={{ color: "var(--primary)" }}>Ask for a new link</Link>
      </div>
    </AuthCard>
  );
}
