import { useId, type ReactNode } from "react";

interface FieldProps {
  label: string;
  /** Said to screen readers only, where a heading or placeholder already shows it. */
  hideLabel?: boolean;
  error?: string | false | null;
  /** Something to know about it, until there is an error to show there instead. */
  hint?: string | null;
  className?: string;
  children: (props: { id: string; "aria-invalid": boolean; "aria-describedby": string | undefined }) => ReactNode;
}

/** A form control with its label above and what is wrong with it below. */
export function Field({ label, hideLabel, error, hint, className, children }: FieldProps) {
  const id = useId();
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className={className}>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "block text-sm font-medium mb-2"}>
        {label}
      </label>
      {children({ id, "aria-invalid": !!error, "aria-describedby": describedBy })}
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
      {hint && !error && <p id={`${id}-hint`} className="mt-2 text-xs" style={{ color: "var(--text-secondary)" }}>{hint}</p>}
    </div>
  );
}

export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="mt-1 text-sm" style={{ color: "var(--negative)" }}>
      {children}
    </p>
  );
}

/** After a failed try to save, moves to the first field that needs attention. */
export function focusFirstProblem() {
  requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
}

export const inputClass = "w-full h-14 px-4 rounded-xl text-base";
