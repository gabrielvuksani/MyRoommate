interface SubmitBarProps {
  label: string;
  pendingLabel: string;
  isPending: boolean;
  onSubmit: () => void;
}

/** The save button pinned above the bottom bar on the long forms. */
export function SubmitBar({ label, pendingLabel, isPending, onSubmit }: SubmitBarProps) {
  return (
    <div className="fixed bottom-0 left-0 right-0 z-30 pointer-events-none">
      <div className="max-w-[430px] mx-auto px-4 pb-28 low:pb-[calc(var(--bar-gap)+62px)]">
        <button
          type="button"
          onClick={onSubmit}
          disabled={isPending}
          className="w-full py-4 low:py-3 rounded-2xl font-semibold text-base text-white pointer-events-auto disabled:opacity-60 disabled:cursor-not-allowed"
          style={{
            background: "linear-gradient(135deg, var(--primary-fill) 0%, #4f46e5 100%)",
            border: "1px solid rgba(255, 255, 255, 0.2)",
            boxShadow: "0 8px 32px rgba(59, 130, 246, 0.3)",
          }}
        >
          {isPending ? pendingLabel : label}
        </button>
      </div>
    </div>
  );
}
