import { useEffect, useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import { forgotPasswordSchema } from "@shared/rules";
import { apiRequest } from "@/lib/queryClient";
import { AuthCard, authButton, authLink } from "@/components/auth-card";
import { ErrorNote } from "@/components/error-note";
import { Field, focusFirstProblem } from "@/components/field";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [problem, setProblem] = useState("");
  const askMutation = useMutation({
    mutationFn: () => apiRequest("POST", "/api/forgot-password", { email }),
    meta: { inline: true },
  });

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const found = forgotPasswordSchema.safeParse({ email }).error?.issues[0].message ?? "";
    setProblem(found);
    if (found) focusFirstProblem();
    else askMutation.mutate();
  };

  return (
    <AuthCard
      title="New Password"
      text="We email you a link to choose one"
      note={askMutation.isError && <ErrorNote>{askMutation.error.message}</ErrorNote>}
    >
      {askMutation.isSuccess ? (
        <div role="status" className="space-y-2 text-sm" style={{ color: "var(--text-secondary)" }}>
          <p className="text-base font-semibold" style={{ color: "var(--text-primary)" }}>
            If that address has an account, we sent a link.
          </p>
          <p>It works once, for one hour. If nothing arrives, look in your spam folder.</p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate>
          <Field label="Email Address *" error={problem}>
            {(field) => (
              <input
                {...field}
                type="email"
                required
                placeholder="your@email.com"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setProblem("");
                }}
                className="input-modern w-full h-12"
              />
            )}
          </Field>
          <button type="submit" disabled={askMutation.isPending} className={authButton}>
            {askMutation.isPending ? "Please wait…" : "Send link"}
          </button>
        </form>
      )}
      <div className="mt-6 text-center">
        <Link href="/auth" className={authLink} style={{ color: "var(--primary)" }}>Back to sign in</Link>
      </div>
    </AuthCard>
  );
}
