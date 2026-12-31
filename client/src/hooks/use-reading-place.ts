import { useEffect, useLayoutEffect, useRef } from "react";

/** Less than a message, so whoever has scrolled up to read one is left alone. */
const AT_THE_END = 40;

/** The first message in view, how far below the header it stands (less than nothing when it begins behind it), and how high it was. */
interface Place {
  message: Element;
  top: number;
  height: number;
}

/**
 * Keeps the reader's place in the chat, whatever changes around it: older messages, a turned phone, another size, a
 * keyboard, a longer draft. Only the reader moves away from it, by scrolling. At the end of the chat, the end stays
 * in view, and new messages with it. Mark each message with data-message.
 */
export function useReadingPlace({ oldest, newest, isNewestMine }: { oldest?: string; newest?: string; isNewestMine: boolean }) {
  const header = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const place = useRef<Place | "the end">("the end");
  const seesTheEnd = useRef(true);
  /** How the list was left the last time it was put right, to tell the reader's scrolling from everything else. */
  const left = useRef({ size: "", scrollTop: NaN });

  const messages = () => Array.from(content.current!.querySelectorAll("[data-message]"));
  const sizeNow = () => [list.current!.clientWidth, list.current!.clientHeight, list.current!.scrollHeight].join();
  /** Where the part that can be seen begins. The header may lie over the list, or above it. */
  const topInView = () => Math.max(list.current!.getBoundingClientRect().top, header.current!.getBoundingClientRect().bottom);
  const look = () => {
    const { scrollTop, clientHeight, scrollHeight } = list.current!;
    seesTheEnd.current = scrollTop + clientHeight > scrollHeight - AT_THE_END;
  };

  const putBack = () => {
    const element = list.current;
    if (!element || messages().length === 0) return;
    if (place.current === "the end") element.scrollTop = element.scrollHeight;
    else if (place.current.message.isConnected) {
      const { message, top, height } = place.current;
      const now = message.getBoundingClientRect();
      // Someone halfway through a long message stays halfway, also when it has fewer lines now.
      const wanted = top < 0 ? (top / height) * now.height : top;
      element.scrollTop += now.top - topInView() - wanted;
    }
    left.current = { size: sizeNow(), scrollTop: element.scrollTop };
    look();
  };

  useLayoutEffect(putBack, [oldest]);
  useLayoutEffect(() => {
    if (seesTheEnd.current || isNewestMine) place.current = "the end";
    putBack();
  }, [newest]);

  useEffect(() => {
    const element = list.current!;
    const scrolled = () => {
      // The browser scrolls too, when the text wraps anew and there is less of it. Then the observer puts it right.
      if (sizeNow() !== left.current.size || element.scrollTop === left.current.scrollTop) return;
      left.current.scrollTop = NaN;
      look();
      const top = topInView();
      const first = messages().find((message) => message.getBoundingClientRect().bottom > top);
      if (seesTheEnd.current || !first) place.current = "the end";
      else {
        const box = first.getBoundingClientRect();
        place.current = { message: first, top: box.top - top, height: box.height };
      }
    };
    const resized = new ResizeObserver(putBack);
    element.addEventListener("scroll", scrolled);
    // With what is around the text too. A lower page has less of that, and the text can keep its height in it.
    for (const part of [element, content.current!]) resized.observe(part, { box: "border-box" });
    return () => {
      element.removeEventListener("scroll", scrolled);
      resized.disconnect();
    };
  }, []);

  return { header, list, content };
}
