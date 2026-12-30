import { useEffect, useRef, useState } from "react";
import { useKeyboard } from "@/hooks/use-keyboard";

interface SubmitBarProps {
  label: string;
  pendingLabel: string;
  isPending: boolean;
  onSubmit: () => void;
}

/** The save button at the end of a long form. See .submit-bar and .typing in index.css for where it is. */
export function SubmitBar({ label, pendingLabel, isPending, onSubmit }: SubmitBarProps) {
  const { isOpen: isTyping, height: heightLeft } = useKeyboard();

  // Room to scroll this button up from behind a keyboard that covers the page. When the keyboard closes, the button
  // goes back above the bottom bar and the room is above it, until nobody sees it. Any sooner, and the page would jump.
  const space = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const covered = window.innerHeight - heightLeft;
  if (isTyping && covered !== room) setRoom(covered);
  useEffect(() => {
    if (isTyping || room === 0) return;
    const sight = new IntersectionObserver(([{ isIntersecting }]) => isIntersecting || setRoom(0));
    sight.observe(space.current!);
    return () => sight.disconnect();
  }, [isTyping, room]);
  const height = room && `calc(${room}px - var(--above-bar) + 16px)`; // less what is free already where the bar was

  return (
    <>
      <div ref={space} style={{ height: isTyping ? 0 : height }} />
      <div className="submit-bar px-4">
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
      <div style={{ height: isTyping ? height : 0 }} />
    </>
  );
}
