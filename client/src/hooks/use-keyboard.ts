import { useSyncExternalStore } from "react";

/** The height of the part of the page that shows, as it is without zooming in. */
function shownHeight(): number {
  const { height, scale } = window.visualViewport ?? { height: window.innerHeight, scale: 1 };
  return height * scale;
}

/**
 * Whether a phone's own keyboard covers part of the screen: someone is in a text field, and much less
 * of the screen is left than there is. Some browsers make the page smaller for it and others only the
 * part that shows, and visualViewport is right in both.
 */
export function isKeyboardOpen(): boolean {
  if (!window.matchMedia("(pointer: coarse)").matches || !document.activeElement?.matches("input, textarea")) return false;
  const [short, long] = [window.screen.width, window.screen.height].sort((a, b) => a - b); // Not every phone turns these around.
  const whole = window.innerWidth > short ? short : long;
  return shownHeight() < whole * 0.7;
}

/** How much height there is to work with: above the keyboard, or all of the page. */
export const heightLeft = (): number => Math.round(isKeyboardOpen() ? shownHeight() : window.innerHeight);

/** How much of the bottom of the page is behind the keyboard. Nothing where the page itself got smaller. */
export function behindKeyboard(): number {
  const seen = window.visualViewport;
  if (!seen || seen.scale > 1.01 || !isKeyboardOpen()) return 0; // Zoomed in, the browser moves the view to the field.
  return Math.max(0, Math.round(window.innerHeight - seen.offsetTop - seen.height));
}

function subscribe(check: () => void) {
  const all: [EventTarget | null, string][] = [
    [window.visualViewport, "resize"], [window.visualViewport, "scroll"], [window, "resize"], [document, "focusin"], [document, "focusout"],
  ];
  for (const [target, event] of all) target?.addEventListener(event, check);
  return () => all.forEach(([target, event]) => target?.removeEventListener(event, check));
}

export const useKeyboardOpen = () => useSyncExternalStore(subscribe, isKeyboardOpen);

/** For what is at the bottom of a page, so it can sit right above the keyboard while that is open. */
export function useKeyboard() {
  const isOpen = useKeyboardOpen();
  const height = useSyncExternalStore(subscribe, heightLeft);
  const behind = useSyncExternalStore(subscribe, behindKeyboard);
  // So little that whatever someone is typing in needs all of it, as on a phone held sideways.
  return { isOpen, height, behind, isTight: isOpen && height < 300 };
}
