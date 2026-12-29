import { useEffect, useState, type ComponentProps, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { loginSchema, registerSchema } from "@shared/rules";
import { useAuth } from "@/hooks/use-auth";
import { shrinkAvatar } from "@/lib/avatars";
import { AuthCard, authButton, authLink, PasswordInput, passwordStyle } from "@/components/auth-card";
import { ErrorNote } from "@/components/error-note";
import { Field, focusFirstProblem } from "@/components/field";
import { SignupAvatarSelector } from "@/components/SignupAvatarSelector";

const emptyForm = { email: "", password: "", confirmPassword: "", firstName: "", lastName: "", profileColor: "blue" };
type FormField = keyof typeof emptyForm;

const labels: Partial<Record<FormField, string>> = {
  email: "Email Address",
  password: "Password",
  confirmPassword: "Confirm Password",
  firstName: "First Name",
  lastName: "Last Name",
};

export default function AuthPage() {
  const { loginMutation, registerMutation } = useAuth();
  const [isLogin, setIsLogin] = useState(true);
  const [form, setForm] = useState(emptyForm);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [isPreparing, setIsPreparing] = useState(false);
  const [photoProblem, setPhotoProblem] = useState("");
  const [problems, setProblems] = useState<Partial<Record<FormField, string>>>({});
  const mutation = isLogin ? loginMutation : registerMutation;
  // Only offered when this server can send the email.
  const { data: reset } = useQuery<{ available: boolean }>({ queryKey: ["/api/forgot-password"] });

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const update = (field: FormField, value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
    setProblems(({ [field]: _, ...others }) => others);
    if (mutation.isError) mutation.reset();
  };

  const choosePhoto = async (file: File | null) => {
    setPhotoProblem("");
    setIsPreparing(true);
    try {
      setPhoto(file && (await shrinkAvatar(file)));
    } catch (error) {
      setPhotoProblem((error as Error).message);
    }
    setIsPreparing(false);
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const required: FormField[] = isLogin
      ? ["email", "password"]
      : ["email", "firstName", "lastName", "password", "confirmPassword"];
    const found: typeof problems = {};
    for (const issue of (isLogin ? loginSchema : registerSchema).safeParse(form).error?.issues ?? []) {
      found[issue.path[0] as FormField] ??= issue.message;
    }
    for (const field of required) if (!form[field].trim()) found[field] = `${labels[field]} is required`;
    setProblems(found);
    if (Object.keys(found).length > 0) return focusFirstProblem();

    if (isLogin) loginMutation.mutate({ email: form.email, password: form.password });
    else registerMutation.mutate({ ...form, photo });
  };

  const input = (field: FormField, more: ComponentProps<"input">) => (
    <Field label={`${labels[field]} *`} error={problems[field]}>
      {(props) => (
        <input
          {...props}
          required
          value={form[field]}
          onChange={(event) => update(field, event.target.value)}
          className="input-modern w-full h-12"
          {...more}
        />
      )}
    </Field>
  );

  return (
    <AuthCard
      title={isLogin ? "Sign In" : "Create Account"}
      text={isLogin ? "Welcome back" : "There's always room for one more"}
      note={mutation.isError && <ErrorNote>{mutation.error.message}</ErrorNote>}
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {input("email", {
          type: "email",
          placeholder: "your@email.com",
          autoComplete: "email",
          autoCapitalize: "none",
          spellCheck: false,
        })}

        {!isLogin && (
          <div className="rounded-2xl p-4 space-y-3" style={{ background: "var(--surface-secondary)", border: "1px solid var(--border)" }}>
            <SignupAvatarSelector
              firstName={form.firstName}
              lastName={form.lastName}
              email={form.email}
              profileColor={form.profileColor}
              profileImage={photo}
              isPreparing={isPreparing}
              onColorChange={(color) => update("profileColor", color)}
              onImageChange={choosePhoto}
            />
            {photoProblem && (
              <p role="alert" className="text-sm" style={{ color: "var(--negative)" }}>{photoProblem}</p>
            )}
            {input("firstName", { placeholder: "John", autoComplete: "given-name" })}
            {input("lastName", { placeholder: "Doe", autoComplete: "family-name" })}
          </div>
        )}

        <PasswordInput>
          {(type) => input("password", { type, autoComplete: isLogin ? "current-password" : "new-password", style: passwordStyle })}
        </PasswordInput>
        {isLogin && reset?.available && (
          <div className="!mt-1 -mb-4 text-right">
            <Link href="/forgot-password" className={`${authLink} -mr-3`} style={{ color: "var(--primary)" }}>Forgot your password?</Link>
          </div>
        )}
        {!isLogin && (
          <>
            <p className="text-xs !mt-2" style={{ color: "var(--text-secondary)" }}>At least 8 characters</p>
            <PasswordInput>
              {(type) => input("confirmPassword", { type, autoComplete: "new-password", style: passwordStyle })}
            </PasswordInput>
          </>
        )}

        <button type="submit" disabled={mutation.isPending || isPreparing} className={authButton}>
          {mutation.isPending ? "Please wait…" : isLogin ? "Sign In" : "Create Account"}
        </button>
      </form>

      <div className="mt-6 text-center">
        <button
          type="button"
          onClick={() => {
            setIsLogin(!isLogin);
            setProblems({});
            setForm({ ...emptyForm, email: form.email });
            void choosePhoto(null);
            mutation.reset();
          }}
          className="text-sm rounded-lg px-3 min-h-11"
          style={{ color: "var(--text-secondary)" }}
        >
          {isLogin ? "Don't have an account? " : "Already have an account? "}
          <span className="font-semibold" style={{ color: "var(--primary)" }}>{isLogin ? "Sign up" : "Sign in"}</span>
        </button>
      </div>
    </AuthCard>
  );
}
