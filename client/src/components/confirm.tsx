import { cloneElement, useEffect, useRef, useState, type MouseEvent, type ReactElement } from "react";
import { goTo, placesNear, usePassOn } from "@/lib/focus";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface Asked {
  title: string;
  description: string;
  /** What the button that goes ahead says, such as "Delete bill". */
  action: string;
  /** Has to hand over everything the server needs to know. By the time it runs, the page may show something else. */
  onConfirm: () => void;
}

let show: (asked: Asked, trigger: HTMLElement) => void = () => {};

/**
 * Asks before something that cannot be taken back. The question is fixed at the moment it opens: its words, its
 * button and what it does. Nothing that arrives later changes it or takes it away. If it is not true any more, the
 * server says no, the page catches up, and they can ask again.
 */
export function Confirm({ trigger, ...asked }: Asked & { /** The button that opens the question. */ trigger: ReactElement }) {
  const button = useRef<HTMLElement>(null);
  usePassOn(button); // Someone else can be first, and then there is nothing left to ask.
  return cloneElement(trigger, {
    ref: button,
    "aria-haspopup": "dialog",
    onClick: (event: MouseEvent<HTMLElement>) => show(asked, event.currentTarget),
  });
}

/** The one place where questions are shown. It belongs to the page, so a question goes when someone goes elsewhere. */
export function Question() {
  const [asked, setAsked] = useState<Asked | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  /** Who gets the focus when it closes: the button that opened it, or what is near that. */
  const back = useRef<(Element | null | undefined)[]>([]);
  useEffect(() => {
    show = (next, from) => {
      back.current = [from, ...placesNear(from)];
      setAsked(next);
      setIsOpen(true);
    };
  }, []);

  if (!asked) return null;
  const goAhead = () => {
    const [from, card, ...others] = back.current;
    back.current = [card, from, ...others]; // The button goes when there is nothing left to ask, and its card may stay.
    asked.onConfirm();
  };
  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogContent
        role="alertdialog"
        className="p-6"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          goTo(...back.current);
        }}
      >
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="text-xl font-bold leading-snug break-words" style={{ color: "var(--text-primary)" }}>
            {asked.title}
          </DialogTitle>
          <DialogDescription style={{ color: "var(--text-secondary)" }}>{asked.description}</DialogDescription>
        </DialogHeader>
        <div className="mt-6 flex gap-3">
          <DialogClose
            className="flex-1 min-h-12 rounded-xl px-4 py-2 font-semibold"
            style={{ background: "var(--surface-secondary)", color: "var(--text-primary)", border: "1px solid var(--border-strong)" }}
          >
            Cancel
          </DialogClose>
          {/* Once: it can still be pressed while it fades away. */}
          <DialogClose onClick={isOpen ? goAhead : undefined} className="flex-1 min-h-12 rounded-xl px-4 py-2 font-semibold text-white bg-red-700">
            {asked.action}
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
