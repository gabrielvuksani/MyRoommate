import type { ReactElement } from "react";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";

interface ConfirmProps {
  /** The button that opens the question. */
  trigger: ReactElement;
  title: string;
  description: string;
  /** What the button that goes ahead says, such as "Delete bill". */
  action: string;
  onConfirm: () => void;
}

/** Asks before something that cannot be taken back. */
export function Confirm({ trigger, title, description, action, onConfirm }: ConfirmProps) {
  return (
    <Dialog>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent role="alertdialog" className="p-6">
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="text-xl font-bold leading-snug break-words" style={{ color: "var(--text-primary)" }}>
            {title}
          </DialogTitle>
          <DialogDescription style={{ color: "var(--text-secondary)" }}>{description}</DialogDescription>
        </DialogHeader>
        <div className="mt-6 flex gap-3">
          <DialogClose
            className="flex-1 min-h-12 rounded-xl px-4 py-2 font-semibold"
            style={{ background: "var(--surface-secondary)", color: "var(--text-primary)", border: "1px solid var(--border-strong)" }}
          >
            Cancel
          </DialogClose>
          <DialogClose onClick={onConfirm} className="flex-1 min-h-12 rounded-xl px-4 py-2 font-semibold text-white bg-red-700">
            {action}
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
