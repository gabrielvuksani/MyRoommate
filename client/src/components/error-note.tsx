import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { AlertCircle, X } from "lucide-react";
import { useLocation } from "wouter";
import { Fleeting } from "@/lib/focus";
import { notice } from "@/lib/notice";

/** The one way the app says that something did not work. */
export function ErrorNote({ children, onDismiss }: { children: ReactNode; onDismiss?: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-2xl p-4 text-sm shadow-lg"
      style={{ background: "var(--error-surface)", border: "1px solid var(--negative)", color: "var(--text-primary)" }}
    >
      <AlertCircle size={20} className="mt-0.5 shrink-0" style={{ color: "var(--negative)" }} aria-hidden />
      <div className="min-w-0 flex-1 break-words">{children}</div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="-m-3 flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
        >
          <X size={18} aria-hidden />
        </button>
      )}
    </div>
  );
}

/** Why the button below it did not work. It comes into view by itself, because a form can be longer than the screen. */
export function SubmitError({ error, className = "" }: { error: Error | null; className?: string }) {
  const note = useRef<HTMLDivElement>(null);
  useEffect(() => {
    note.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  return error && <div ref={note} className={`scroll-my-4 ${className}`}><ErrorNote>{error.message}</ErrorNote></div>;
}

/** Shows failed saves from anywhere in the app, once nobody is typing. See the mutation cache in lib/queryClient. */
export function Notice() {
  const message = useSyncExternalStore(notice.subscribe, notice.get);
  const [location] = useLocation();
  useLayoutEffect(notice.pageChanged, [location]);
  const before = useRef<Element | null>(null);
  if (!message) return null;
  return (
    <Fleeting
      next={() => [before.current]}
      onFocus={(event) => (before.current = event.relatedTarget)}
      className="notice pointer-events-auto fixed inset-x-4 z-[200] mx-auto max-w-[398px]"
      style={{ top: "calc(12px + env(safe-area-inset-top, 0px))" }}
    >
      <ErrorNote onDismiss={notice.clear}>{message}</ErrorNote>
    </Fleeting>
  );
}
