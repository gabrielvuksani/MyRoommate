import { useEffect, useRef, useState } from "react";
import { useKeyboardCover } from "@/hooks/use-keyboard";
import { BusyButton } from "@/lib/focus";

interface SubmitBarProps {
  label: string;
  pendingLabel: string;
  isPending: boolean;
  onSubmit: () => void;
  /** Stays in view above the bottom bar until its place at the end is reached. */
  floats?: boolean;
}

/** The save button at the end of a long form. See .submit-bar and .typing in index.css for where it is. */
export function SubmitBar({ label, pendingLabel, isPending, onSubmit, floats = true }: SubmitBarProps) {
  // Room to scroll this button up from behind a keyboard that covers the page. When the keyboard closes, the button
  // goes back above the bottom bar and the room is above it, until nobody sees it. Any sooner, and the page would jump.
  const covered = useKeyboardCover();
  const [kept, setKept] = useState(0);
  const space = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (covered > 0) return setKept(covered);
    if (kept === 0) return;
    const sight = new IntersectionObserver(([{ isIntersecting }]) => isIntersecting || setKept(0));
    sight.observe(space.current!);
    return () => sight.disconnect();
  }, [covered, kept]);
  const room = (height: number) => ({ height: height && `calc(${height}px - var(--above-bar) + 16px)` }); // less what is free where the bar was

  return (
    <>
      <div ref={space} style={room(covered > 0 ? 0 : kept)} />
      <div className={`px-4 ${floats ? "submit-bar" : ""}`}>
        <BusyButton
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true }); // Some browsers leave it in the field. The keyboard has to go, or a note about a failed save stays hidden.
            onSubmit();
          }}
          isBusy={isPending}
          className="w-full py-4 low:py-3 rounded-2xl font-semibold text-base text-white pointer-events-auto aria-disabled:opacity-60 aria-disabled:cursor-not-allowed"
          style={{
            background: "linear-gradient(135deg, var(--primary-fill) 0%, #4f46e5 100%)",
            border: "1px solid rgba(255, 255, 255, 0.2)",
            boxShadow: "0 8px 32px rgba(59, 130, 246, 0.3)",
          }}
        >
          {isPending ? pendingLabel : label}
        </BusyButton>
      </div>
      <div style={room(covered)} />
    </>
  );
}
