import { Fragment, type ReactNode } from "react";

interface SegmentedTabsProps<T extends string> {
  /** What is being chosen, for screen readers. */
  label: string;
  value: T;
  onChange: (value: T) => void;
  tabs: { value: T; label: ReactNode }[];
}

/** The pill of choices above a list. */
export function SegmentedTabs<T extends string>({ label, value, onChange, tabs }: SegmentedTabsProps<T>) {
  return (
    <div className="flex justify-center">
      <div
        role="group"
        aria-label={label}
        className="flex p-1 rounded-2xl border"
        style={{ background: "var(--surface-secondary)", borderColor: "var(--border)", boxShadow: "0 2px 8px rgba(0, 0, 0, 0.04)" }}
      >
        {tabs.map((tab, index) => (
          <Fragment key={tab.value}>
            {index > 0 && <div className="w-px my-2" style={{ background: "var(--border-strong)" }} />}
            <button
              type="button"
              onClick={() => onChange(tab.value)}
              aria-pressed={value === tab.value}
              className="min-h-11 px-4 rounded-xl text-sm font-medium flex items-center"
              style={{
                background: value === tab.value ? "var(--primary-fill)" : "transparent",
                color: value === tab.value ? "white" : "var(--text-secondary)",
              }}
            >
              {tab.label}
            </button>
          </Fragment>
        ))}
      </div>
    </div>
  );
}
