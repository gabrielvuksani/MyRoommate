import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { showMoney } from "@shared/money";
import type { Debt } from "@shared/schema";
import { deleteAccountKey, useAuth } from "@/hooks/use-auth";
import { useHousehold } from "@/hooks/use-household";
import { refresh } from "@/lib/live";
import { queryClient } from "@/lib/queryClient";
import { PasswordInput, passwordStyle } from "@/components/auth-card";
import { ErrorNote } from "@/components/error-note";
import { Field, focusFirstProblem } from "@/components/field";
import { LoadFailed, waitingFor } from "@/components/load-state";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

const primaryText = { color: "var(--text-primary)" };
const secondaryText = { color: "var(--text-secondary)" };

export function DeleteAccount() {
  const { deleteMutation } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        // It cannot be called back once it is on its way, and what went wrong has to be seen.
        if (queryClient.isMutating({ mutationKey: deleteAccountKey }) > 0) return;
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
      <DialogContent role="alertdialog" hideClose={deleteMutation.isPending} className="p-6 max-h-[90dvh] overflow-y-auto">
        <Question />
      </DialogContent>
    </Dialog>
  );
}

function Question() {
  const { user, deleteMutation } = useAuth();
  const household = useHousehold().data;
  // Never from the last time this was open, and not after a failed refresh either.
  const debtsQuery = useQuery<Debt[]>({ queryKey: ["/api/user/debts"], gcTime: 0 });
  const waiting = debtsQuery.isError
    ? <LoadFailed what="what is still owed" error={debtsQuery.error} onRetry={() => void debtsQuery.refetch()} />
    : waitingFor("what is still owed", debtsQuery);
  const [password, setPassword] = useState("");
  const [isEmpty, setIsEmpty] = useState(false);
  const isLastOne = household?.members.length === 1;
  const isAdmin = household?.members.some((member) => member.userId === user!.id && member.role === "admin");

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setIsEmpty(!password);
    if (!password) return focusFirstProblem();
    deleteMutation.mutate(
      { password, home: household?.id ?? null, confirmDelete: isLastOne || undefined },
      // Someone may have moved meanwhile, so this may have to say something else now.
      { onError: () => refresh("members") },
    );
  };

  return (
    <>
      <DialogHeader className="pr-10 text-left">
        <DialogTitle className="text-xl font-bold leading-snug" style={primaryText}>Delete your account?</DialogTitle>
        <DialogDescription style={secondaryText}>
          Your profile, listings and photos are deleted.{" "}
          {isLastOne
            ? `You are the last one in “${household!.name}”, so the household and everything in it is deleted too.`
            : "Bills and messages you shared stay with your household, marked Former member."}
          {isAdmin && !isLastOne && " Whoever has lived there longest becomes the admin."} This cannot be undone.
        </DialogDescription>
      </DialogHeader>
      {waiting ? <div className="mt-4">{waiting}</div> : (
        <form onSubmit={handleSubmit} noValidate className="mt-4 space-y-4">
          <Debts debts={debtsQuery.data!} />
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
          {deleteMutation.isError && <ErrorNote>{deleteMutation.error.message}</ErrorNote>}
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
              <button
                type="submit"
                disabled={debtsQuery.isFetching}
                className="flex-1 min-h-12 rounded-xl px-4 py-2 font-semibold text-white bg-red-700 disabled:opacity-60"
              >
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
function Debts({ debts }: { debts: Debt[] }) {
  if (debts.length === 0) return null;
  const name = ({ user }: Debt) => user.firstName || "Someone";
  return (
    <div className="p-3 rounded-xl text-sm" style={{ background: "var(--surface-secondary)", ...primaryText }}>
      <h3 className="font-semibold mb-1">Still owed</h3>
      <ul className="space-y-1">
        {debts.map((debt) => (
          <li key={debt.user.id} className="break-words">
            {[
              debt.youOwe > 0 && `You owe ${name(debt)} ${showMoney(debt.youOwe)}`,
              debt.owesYou > 0 && `${name(debt)} owes you ${showMoney(debt.owesYou)}`,
            ].filter(Boolean).join(". ")}
          </li>
        ))}
      </ul>
    </div>
  );
}
