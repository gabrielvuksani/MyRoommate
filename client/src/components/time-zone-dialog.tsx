import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Edit3 } from "lucide-react";
import { deviceZone } from "@/lib/dates";
import { BusyButton } from "@/lib/focus";
import { refresh } from "@/lib/live";
import { apiRequest } from "@/lib/queryClient";
import { findZones, timeIn, zoneChoice, zoneChoices } from "@/lib/time-zones";
import { SubmitError } from "@/components/error-note";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

const primaryText = { color: "var(--text-primary)" };
const secondaryText = { color: "var(--text-secondary)" };

/** Lets an admin choose the zone the home uses: first from a list, and then one question before it is saved. */
export function TimeZoneDialog({ zone, className }: { zone: string; className: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const changeMutation = useMutation({
    mutationFn: (timeZone: string) => apiRequest("PATCH", "/api/households/current/time-zone", { timeZone }),
    onSuccess: () => {
      setIsOpen(false);
      refresh("members");
    },
    meta: { inline: true },
  });

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        setIsOpen(open);
        if (!open) return;
        setQuery("");
        setChosen(null);
        changeMutation.reset();
      }}
    >
      <DialogTrigger aria-label="Change time zone" className={className} style={{ background: "var(--surface-secondary)", ...secondaryText }}>
        <Edit3 size={16} aria-hidden />
      </DialogTrigger>
      {chosen ? (
        <DialogContent role="alertdialog" className="p-6">
          <DialogHeader className="pr-10 text-left">
            <DialogTitle className="text-xl font-bold leading-snug" style={primaryText}>
              Change to {zoneChoice(chosen).city} time?
            </DialogTitle>
            <DialogDescription style={secondaryText}>7:00 PM stays 7:00 PM. Reminders follow the new time.</DialogDescription>
          </DialogHeader>
          <SubmitError error={changeMutation.error} className="mt-4" />
          <div className="mt-6 flex gap-3">
            <BusyButton
              onClick={() => {
                setChosen(null);
                changeMutation.reset();
              }}
              isBusy={changeMutation.isPending}
              className="flex-1 min-h-12 rounded-xl px-4 py-2 font-semibold aria-disabled:opacity-60"
              style={{ background: "var(--surface-secondary)", ...primaryText, border: "1px solid var(--border-strong)" }}
            >
              Back
            </BusyButton>
            <BusyButton
              onClick={() => changeMutation.mutate(chosen)}
              isBusy={changeMutation.isPending}
              className="flex-1 min-h-12 rounded-xl px-4 py-2 font-semibold text-white aria-disabled:opacity-60"
              style={{ background: "var(--primary-fill)" }}
            >
              {changeMutation.isPending ? "Changing…" : "Change"}
            </BusyButton>
          </div>
        </DialogContent>
      ) : (
        <DialogContent
          aria-describedby={undefined}
          className="flex flex-col h-[36rem] overflow-hidden"
          onOpenAutoFocus={(event) => {
            // On a phone the keyboard would cover half the list, and the likely ones are on top.
            if (!window.matchMedia("(pointer: coarse)").matches) return;
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
        >
          <ZoneList zone={zone} query={query} onQuery={setQuery} onChoose={(next) => (next === zone ? setIsOpen(false) : setChosen(next))} />
        </DialogContent>
      )}
    </Dialog>
  );
}

interface ZoneListProps {
  zone: string;
  query: string;
  onQuery: (query: string) => void;
  onChoose: (zone: string) => void;
}

function ZoneList({ zone, query, onQuery, onChoose }: ZoneListProps) {
  const id = useId();
  const now = useNow();
  const choices = useMemo(() => zoneChoices(zone), [zone]);
  const found = useMemo(() => findZones(choices, query), [choices, query]);
  // The one that Enter chooses. Typing goes to the best match, and nothing is chosen before that.
  const [active, setActive] = useState(-1);
  const optionId = (index: number) => `${id}-${index}`;

  const handleKey = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && found.length > 0) {
      event.preventDefault();
      const next = Math.min(Math.max(active + step, 0), found.length - 1);
      setActive(next);
      document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" });
    }
    if (event.key === "Enter" && found[active]) {
      event.preventDefault();
      onChoose(found[active].zone);
    }
  };

  return (
    <>
      <DialogHeader className="p-6 pb-4 text-left space-y-4 group-data-[tight]/dialog:p-2 group-data-[tight]/dialog:pr-14">
        <DialogTitle className="text-xl font-bold pr-10 group-data-[tight]/dialog:sr-only" style={primaryText}>Time zone at home</DialogTitle>
        <Input
          role="combobox"
          aria-label="Search by city or name"
          aria-expanded={found.length > 0}
          aria-autocomplete="list"
          aria-controls={`${id}-list`}
          aria-activedescendant={found[active] && optionId(active)}
          placeholder="Toronto, Eastern Time…"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            onQuery(event.target.value);
            setActive(event.target.value.trim() ? 0 : -1);
            document.getElementById(`${id}-list`)?.scrollTo(0, 0);
          }}
          onKeyDown={handleKey}
          className="h-12 rounded-xl text-base md:text-base"
        />
      </DialogHeader>
      <p role="status" className={found.length > 0 ? "sr-only" : "px-6 text-sm break-words"} style={secondaryText}>
        {found.length > 0
          ? `${found.length} time zones`
          : `Nothing found for “${query.trim()}”. Try a big city nearby, or a name such as Eastern Time.`}
      </p>
      <ul id={`${id}-list`} role="listbox" aria-label="Time zones" hidden={found.length === 0} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 pb-3">
        {found.map((choice, index) => (
          <li
            key={choice.zone}
            id={optionId(index)}
            role="option"
            aria-selected={index === active}
            onClick={() => onChoose(choice.zone)}
            className="flex items-center justify-between gap-3 min-h-14 px-3 py-2 rounded-xl cursor-pointer"
            style={index === active ? { background: "var(--surface-secondary)", outline: "2px solid var(--primary)", outlineOffset: -2 } : undefined}
          >
            <span className="min-w-0">
              <span className="block font-medium break-words" style={primaryText}>{choice.city}</span>
              <span className="block text-sm" style={secondaryText}>
                {[choice.name, choice.zone === zone ? "Used now" : choice.zone === deviceZone() && "This device"].filter(Boolean).join(" · ")}
              </span>
            </span>
            <span className="shrink-0 text-sm tabular-nums" style={secondaryText}>{timeIn(choice.zone, now)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Now, again each time a new minute starts. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setTimeout(() => setNow(new Date()), 60_000 - (now.getTime() % 60_000));
    return () => clearTimeout(timer);
  }, [now]);
  return now;
}
