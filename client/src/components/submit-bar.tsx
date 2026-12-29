import { useEffect, useRef } from "react";
import { useKeyboard } from "@/hooks/use-keyboard";

interface SubmitBarProps {
  label: string;
  pendingLabel: string;
  isPending: boolean;
  onSubmit: () => void;
}

/** The save button pinned above the bottom bar on the long forms, or right above a phone's keyboard while that is open. */
export function SubmitBar({ label, pendingLabel, isPending, onSubmit }: SubmitBarProps) {
  const keyboard = useKeyboard();
  const isAboveKeyboard = keyboard.isOpen && !keyboard.isTight;
  const button = useRef<HTMLButtonElement>(null);

  // The browser scrolls the field someone chooses into view, but knows nothing of the button.
  useEffect(() => {
    if (!isAboveKeyboard) return;
    const clearField = () =>
      requestAnimationFrame(() => {
        if (!button.current || !document.activeElement) return;
        const under = document.activeElement.getBoundingClientRect().bottom + 12 - button.current.getBoundingClientRect().top;
        if (under > 0) window.scrollBy(0, under);
      });
    clearField();
    document.addEventListener("focusin", clearField);
    return () => document.removeEventListener("focusin", clearField);
  }, [isAboveKeyboard]);

  if (keyboard.isTight) return null;
  return (
    <>
      {/* Lets the last field scroll up from behind a keyboard that covers the page. */}
      <div style={{ height: keyboard.isOpen ? window.innerHeight - keyboard.height : 0 }} />
      <div className="fixed left-0 right-0 z-30 pointer-events-none" style={{ bottom: keyboard.behind }}>
        <div className={`max-w-[430px] mx-auto px-4 ${isAboveKeyboard ? "pb-3" : "pb-28 low:pb-[calc(var(--bar-gap)+62px)]"}`}>
          <button
            ref={button}
            type="button"
            // Keeps the keyboard open, or the button would move away from under the finger before the tap counts.
            onMouseDown={(event) => isAboveKeyboard && event.preventDefault()}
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
    </>
  );
}
