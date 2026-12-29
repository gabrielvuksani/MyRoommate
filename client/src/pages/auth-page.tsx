import { useEffect, useState, type ComponentProps, type FormEvent } from "react";
import { Eye, EyeOff, Home, User } from "lucide-react";
import { loginSchema, registerSchema } from "@shared/rules";
import { useAuth } from "@/hooks/use-auth";
import { checkPhoto } from "@/lib/avatars";
import { ErrorNote } from "@/components/error-note";
import { Field, focusFirstProblem } from "@/components/field";
import { SignupAvatarSelector } from "@/components/SignupAvatarSelector";
import { Card, CardContent } from "@/components/ui/card";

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
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoProblem, setPhotoProblem] = useState("");
  const [problems, setProblems] = useState<Partial<Record<FormField, string>>>({});
  const mutation = isLogin ? loginMutation : registerMutation;

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const update = (field: FormField, value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
    setProblems(({ [field]: _, ...others }) => others);
    if (mutation.isError) mutation.reset();
  };

  const choosePhoto = (file: File | null) => {
    try {
      setPhoto(file && checkPhoto(file));
      setPhotoProblem("");
    } catch (error) {
      setPhotoProblem((error as Error).message);
    }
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
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50 dark:from-slate-900 dark:via-slate-800 dark:to-slate-900">
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="w-full max-w-md space-y-8">
          <div className="text-center">
            <div className="w-20 h-20 mx-auto mb-6 bg-gradient-to-br from-emerald-400 to-cyan-400 rounded-3xl flex items-center justify-center shadow-2xl shadow-emerald-500/25">
              <Home size={32} className="text-white" aria-hidden />
            </div>
            <h1 className="text-3xl font-bold text-[#1a1a1a] dark:text-white mb-3">myRoommate</h1>
          </div>

          {mutation.isError && <ErrorNote>{mutation.error.message}</ErrorNote>}

          <Card className="glass-card">
            <CardContent className="p-6">
              <div className="flex items-center space-x-3 mb-6">
                <div className="w-10 h-10 bg-gradient-to-r from-emerald-400 to-cyan-400 rounded-xl flex items-center justify-center">
                  <User className="w-5 h-5 text-white" aria-hidden />
                </div>
                <div>
                  <h2 className="text-lg font-semibold" style={{ color: "var(--text-primary)" }}>
                    {isLogin ? "Sign In" : "Create Account"}
                  </h2>
                  <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
                    {isLogin ? "Welcome back" : "There's always room for one more"}
                  </p>
                </div>
              </div>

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
                  {(type) => input("password", { type, autoComplete: isLogin ? "current-password" : "new-password", style: { paddingRight: 52 } })}
                </PasswordInput>
                {!isLogin && (
                  <>
                    <p className="text-xs !mt-2" style={{ color: "var(--text-secondary)" }}>At least 8 characters</p>
                    <PasswordInput>
                      {(type) => input("confirmPassword", { type, autoComplete: "new-password", style: { paddingRight: 52 } })}
                    </PasswordInput>
                  </>
                )}

                <button
                  type="submit"
                  disabled={mutation.isPending}
                  className="w-full !mt-8 py-4 px-6 bg-gradient-to-r from-emerald-700 to-cyan-700 text-white rounded-2xl font-semibold text-lg hover:shadow-lg disabled:opacity-60 disabled:cursor-not-allowed"
                >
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
                    choosePhoto(null);
                    mutation.reset();
                  }}
                  className="text-sm rounded-lg px-3 min-h-11"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {isLogin ? "Don't have an account? " : "Already have an account? "}
                  <span className="font-semibold" style={{ color: "var(--primary)" }}>{isLogin ? "Sign up" : "Sign in"}</span>
                </button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function PasswordInput({ children }: { children: (type: "text" | "password") => React.ReactNode }) {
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
