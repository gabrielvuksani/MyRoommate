import { useSyncExternalStore } from "react";

/**
 * Whether a phone's own keyboard covers part of the screen: someone is in a text field, and much less
 * of the screen is left than there is. Some browsers make the page smaller for it and others only the
 * part that shows, and visualViewport is right in both.
 */
export function isKeyboardOpen(): boolean {
  if (!window.matchMedia("(pointer: coarse)").matches || !document.activeElement?.matches("input, textarea")) return false;
  const [short, long] = [window.screen.width, window.screen.height].sort((a, b) => a - b); // Not every phone turns these around.
  const whole = window.innerWidth > short ? short : long;
  return (window.visualViewport?.height ?? window.innerHeight) < whole * 0.7;
}

function subscribe(check: () => void) {
  const all: [EventTarget | null, string][] = [
    [window.visualViewport, "resize"], [window, "resize"], [document, "focusin"], [document, "focusout"],
  ];
  for (const [target, event] of all) target?.addEventListener(event, check);
  return () => all.forEach(([target, event]) => target?.removeEventListener(event, check));
}

export const useKeyboardOpen = () => useSyncExternalStore(subscribe, isKeyboardOpen);
