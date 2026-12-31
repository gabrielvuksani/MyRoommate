import { useSyncExternalStore } from "react";

/** The height of the part of the page that shows, as it is without zooming in. */
function shownHeight(): number {
  const { height, scale } = window.visualViewport ?? { height: window.innerHeight, scale: 1 };
  return height * scale;
}

/**
 * Whether a phone's own keyboard covers part of the screen: someone is in a text field, and much less shows than
 * could. Some browsers only make the part that shows smaller for it, so the page is higher than that. Others make the
 * page smaller too, and then less of the screen is left than the browser's own bars ever leave.
 */
export function isKeyboardOpen(): boolean {
  if (!window.matchMedia("(pointer: coarse)").matches || !document.activeElement?.matches("input, textarea")) return false;
  const [short, long] = [window.screen.width, window.screen.height].sort((a, b) => a - b); // Not every phone turns these around.
  const whole = window.innerWidth > short ? short : long;
  return window.innerHeight - shownHeight() > 100 || shownHeight() < whole * 0.74;
}

/** How much height there is to work with: above the keyboard, or all of the page. */
export const heightLeft = (): number => Math.round(isKeyboardOpen() ? shownHeight() : window.innerHeight);

/** How much of the page the keyboard covers, wherever the view is. Nothing where the page itself got smaller. */
export const coveredByKeyboard = (): number => (isKeyboardOpen() ? Math.max(0, Math.round(window.innerHeight - shownHeight())) : 0);

/**
 * Where on the screen the part begins that shows above the keyboard, for what has to be in it. An iPhone moves its view
 * down over the page, up to all the way, so neither the top of the page nor how much the keyboard covers says that.
 */
export function topShown(): number | null {
  const seen = window.visualViewport;
  if (!seen || seen.scale > 1.01 || !isKeyboardOpen()) return null; // Zoomed in, the browser moves the view to the field.
  return Math.max(0, seen.offsetTop);
}

function subscribe(check: () => void) {
  // A tap on something else takes the focus out of the field before it counts. What comes back once nobody is typing
  // would then lie under the finger, so that waits until the tap is over.
  const afterTap = () => setTimeout(check);
  const all: [EventTarget | null, string, () => void][] = [
    [window.visualViewport, "resize", check], [window.visualViewport, "scroll", check], [window, "resize", check],
    [document, "focusin", afterTap], [document, "focusout", afterTap],
  ];
  for (const [target, event, act] of all) target?.addEventListener(event, act);
  return () => all.forEach(([target, event, act]) => target?.removeEventListener(event, act));
}

export const useKeyboardOpen = () => useSyncExternalStore(subscribe, isKeyboardOpen);
export const useKeyboardCover = () => useSyncExternalStore(subscribe, coveredByKeyboard);

/** For what has to fit into what shows. That is from top on, and as high as height, while someone types. */
export function useKeyboard() {
  const isOpen = useKeyboardOpen();
  const height = useSyncExternalStore(subscribe, heightLeft);
  const top = useSyncExternalStore(subscribe, topShown);
  // So little that whatever someone is typing in needs all of it, as on a phone held sideways.
  return { isOpen, height, top, isTight: isOpen && height < 300 };
}
