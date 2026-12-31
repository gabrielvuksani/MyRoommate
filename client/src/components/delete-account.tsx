import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { showMoney } from "@shared/money";
import type { Debt } from "@shared/schema";
import { deleteAccountKey, useAuth, useDeleteAccount } from "@/hooks/use-auth";
import { fetchHome, type HomeDetails } from "@/lib/home";
import { tellApart } from "@/lib/nameUtils";
import { ApiError, apiRequest, homeKey, queryClient } from "@/lib/queryClient";
import { PasswordInput, passwordStyle } from "@/components/auth-card";
import { SubmitError } from "@/components/error-note";
import { Field, focusFirstProblem } from "@/components/field";
import { LoadFailed, Loading } from "@/components/load-state";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

const primaryText = { color: "var(--text-primary)" };
const secondaryText = { color: "var(--text-secondary)" };

/** From the moment it is sent, also before the screen shows it. */
const isBeingDeleted = () => queryClient.isMutating({ mutationKey: deleteAccountKey }) > 0;

export function DeleteAccount() {
  const deleteMutation = useDeleteAccount();
  const [isOpen, setIsOpen] = useState(false);
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        // It cannot be called back once it is on its way, and what went wrong has to be seen.
        if (isBeingDeleted()) return;
        setIsOpen(open);
        deleteMutation.reset();
      }}
    >
      <DialogTrigger
        className="w-full min-h-12 mt-3 px-4 rounded-xl font-semibold flex items-center justify-center gap-2"
        style={{ color: "var(--negative)", border: "1px solid var(--border-strong)" }}
      >
        <Trash2 size={20} aria-hidden />
        Delete my account
      </DialogTrigger>
      <DialogContent
        role="alertdialog"
        hideClose={deleteMutation.isPending}
        className="p-6"
        onOpenAutoFocus={(event) => {
          // While it loads there is only the button that closes it, and Enter would press that.
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
      >
        <Question deleteMutation={deleteMutation} />
      </DialogContent>
    </Dialog>
  );
}

/** Everything the question depends on. */
interface Told {
  home: HomeDetails | null;
  debts: Debt[];
}

async function lookUp(): Promise<Told> {
  const [home, debts] = await Promise.all([
    queryClient.fetchQuery<HomeDetails | null>({ queryKey: homeKey, queryFn: fetchHome }),
    apiRequest("GET", "/api/user/debts").then((res) => res.json()),
  ]);
  return { home, debts };
}

function Question({ deleteMutation }: { deleteMutation: ReturnType<typeof useDeleteAccount> }) {
  const { user } = useAuth();
  // Looked up when it opens, and then it stays as it was read. Only the server saying that it has changed asks again.
  const toldQuery = useQuery({ queryKey: ["what-deleting-does"], queryFn: lookUp, gcTime: 0, staleTime: "static" });
  const [password, setPassword] = useState("");
  const [isEmpty, setIsEmpty] = useState(false);
  const told = toldQuery.isFetching || toldQuery.isError ? undefined : toldQuery.data;
  const isLastOne = told?.home?.members.length === 1;
  const isAdmin = told?.home?.members.some((member) => member.userId === user!.id && member.role === "admin");

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!told || isBeingDeleted()) return;
    setIsEmpty(!password);
    if (!password) return focusFirstProblem();
    const debts = told.debts.map(({ user: { id: userId }, owesYou, youOwe }) => ({ userId, owesYou, youOwe }));
    deleteMutation.mutate(
      { password, isLastOne, debts },
      { onError: (error) => void (error instanceof ApiError && error.status === 409 && toldQuery.refetch()) },
    );
  };
  const problem = <SubmitError error={deleteMutation.error} />;

  return (
    <>
      <DialogHeader className="pr-10 text-left">
        <DialogTitle className="text-xl font-bold leading-snug" style={primaryText}>Delete your account?</DialogTitle>
        <DialogDescription style={secondaryText}>
          Your profile, listings and photos are deleted.{" "}
          {told &&
            (isLastOne
              ? `You are the last one in “${told.home!.name}”, so the household and everything in it is deleted too.`
              : "Bills and messages you shared stay with your household, marked Former member.")}
          {isAdmin && !isLastOne && " Whoever has lived there longest becomes the admin."} This cannot be undone.
        </DialogDescription>
      </DialogHeader>
      {!told ? (
        <div className="mt-4 space-y-4">
          {problem}
          {toldQuery.isFetching ? <Loading /> : <LoadFailed what="what is still owed" error={toldQuery.error} onRetry={() => void toldQuery.refetch()} />}
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="mt-4 space-y-4">
          <Debts {...told} />
          <PasswordInput>
            {(type) => (
              <Field label="Your password" error={isEmpty && "Enter your password"}>
                {(field) => (
                  <input
                    {...field}
                    type={type}
                    required
                    readOnly={deleteMutation.isPending}
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      setIsEmpty(false);
                    }}
                    className="input-modern w-full h-12"
                    style={passwordStyle}
                  />
                )}
              </Field>
            )}
          </PasswordInput>
          {problem}
          {deleteMutation.isPending ? (
            <p role="status" className="min-h-12 flex items-center justify-center font-semibold" style={primaryText}>Deleting your account…</p>
          ) : (
            <div className="flex gap-3">
              <DialogClose
                type="button"
                className="flex-1 min-h-12 rounded-xl px-4 py-2 font-semibold"
                style={{ background: "var(--surface-secondary)", ...primaryText, border: "1px solid var(--border-strong)" }}
              >
                Keep it
              </DialogClose>
              <button type="submit" className="flex-1 min-h-12 rounded-xl px-4 py-2 font-semibold text-white bg-red-700">
                Delete account
              </button>
            </div>
          )}
        </form>
      )}
    </>
  );
}

/** Says what is still open, so nobody forgets it. It does not keep them from going on. */
function Debts({ home, debts }: Told) {
  if (debts.length === 0) return null;
  // Together with everyone at home, because two people can have the same first name and only one of them a debt.
  const nameOf = tellApart([...(home?.members ?? []), ...debts].map(({ user }) => user));
  return (
    <div className="p-3 rounded-xl text-sm" style={{ background: "var(--surface-secondary)", ...primaryText }}>
      <h3 className="font-semibold mb-1">Still owed</h3>
      <ul className="space-y-1">
        {debts.map((debt) => (
          <li key={debt.user.id} className="break-words">
            {[
              debt.youOwe > 0 && `You owe ${nameOf(debt.user.id)} ${showMoney(debt.youOwe)}`,
              debt.owesYou > 0 && `${nameOf(debt.user.id)} owes you ${showMoney(debt.owesYou)}`,
            ].filter(Boolean).join(". ")}
          </li>
        ))}
      </ul>
    </div>
  );
}
