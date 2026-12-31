import { forwardRef, useEffect, useLayoutEffect, useRef, type ComponentPropsWithoutRef, type ElementType, type RefObject } from "react";

// Someone with a keyboard or a screen reader goes on from what has the focus, and loses their place when nothing has it.
// So a button that waits keeps it, a part of the page that goes passes it on, and another page starts at its heading.

type Place = Element | null | undefined;

/** Getting the focus opens a phone's keyboard, which nobody asked for. */
const opensKeyboard = (place: Element) =>
  place.matches("textarea, input:not([type=file], [type=checkbox], [type=radio])") && window.matchMedia("(pointer: coarse)").matches;

/** Off the screen, or behind what stays in its place while the page scrolls under it. */
const isCovered = (place: Element) => {
  const { top, bottom } = place.getBoundingClientRect();
  if (top < 0 || bottom > window.innerHeight) return true; // also a header, which scrolls away on a low screen
  const bars = Array.from(document.querySelectorAll(".floating-header, .chat-header, .submit-bar, .bottom-nav"));
  if (bars.some((bar) => bar.contains(place))) return false;
  return bars.some((bar) => bar.getBoundingClientRect().top < bottom && bar.getBoundingClientRect().bottom > top);
};

/** Gives the focus to the first of these that is still there, or else to the heading of the page. */
export function goTo(...places: Place[]) {
  const place = places.find((one) => one?.isConnected && !opensKeyboard(one)) ?? document.querySelector("main h1");
  if (!(place instanceof HTMLElement)) return;
  if (place.tabIndex < 0) place.tabIndex = -1; // Headings and rows only take it when they are told to.
  place.focus({ preventScroll: true });
  if (isCovered(place)) place.scrollIntoView({ block: "nearest" });
}

/** What someone opens or presses first in a card or a row. */
const mainControl = (item: Element) =>
  item.matches("button") ? item : (item.querySelector("h3 button") ?? item.querySelector("a[href], button") ?? item.querySelector("input") ?? item);

/** Where to go on when something goes: its own card, the one after it, the one before it, or the heading above it. */
export function placesNear(part: Element): Place[] {
  const item = part.closest("[data-item]");
  const around = item ?? part;
  const beside = [around.nextElementSibling, around.previousElementSibling];
  const above = Array.from(document.querySelectorAll("h1, h2, h3")).filter(
    (heading) => heading.compareDocumentPosition(around) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
  return [
    item && item !== part ? mainControl(item) : null,
    ...beside.map((next) => (next?.matches("[data-item], button") ? mainControl(next) : null)),
    above.at(-1),
  ];
}

/** Passes the focus on when this part goes while someone is in it, to these places or else to what is near it. */
export function usePassOn(part: RefObject<Element>, next?: () => Place[]) {
  useLayoutEffect(() => {
    const element = part.current!;
    return () => {
      if (!element.contains(document.activeElement)) return;
      const places = next ? next() : placesNear(element);
      // Once it is gone, and unless what came in its place has taken the focus already.
      queueMicrotask(() => document.activeElement === document.body && goTo(...places));
    };
  }, []);
}

type FleetingProps<T extends ElementType> = ComponentPropsWithoutRef<T> & {
  as?: T;
  /** Where to go on, when that is not what is near it. */
  next?: () => Place[];
};

/**
 * A part of a page that can go while someone is in it, such as a card that is deleted. It passes the focus on. Without
 * places of its own it is one of a list, where the ones beside it are near.
 */
export function Fleeting<T extends ElementType = "div">({ as, next, ...props }: FleetingProps<T>) {
  const Tag: ElementType = as ?? "div";
  const box = useRef<HTMLElement>(null);
  usePassOn(box, next);
  return <Tag ref={box} data-item={next ? undefined : ""} {...props} />;
}

type BusyButtonProps = ComponentPropsWithoutRef<"button"> & { isBusy: boolean };

/** A button that does nothing while it waits for something. It is not switched off, because then it would lose the focus. */
export const BusyButton = forwardRef<HTMLButtonElement, BusyButtonProps>(({ isBusy, onClick, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    {...props}
    aria-disabled={isBusy}
    onClick={(event) => (isBusy ? event.preventDefault() : onClick?.(event))} // which also stops a form from being sent
  />
));

/** Another page, or another step, starts at its heading. Unless what was pressed is still there, as in the bottom bar. */
export function useStartAtHeading(page: string | number | null) {
  const shown = useRef(page);
  useEffect(() => {
    if (page === null || page === shown.current) return; // null while there is none
    const isFirst = shown.current === null;
    shown.current = page;
    if (!isFirst && document.activeElement === document.body) goTo();
  }, [page]);
}
