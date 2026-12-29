import { showMoney } from "@shared/money";

interface AmountProps {
  cents: number;
  /** In rem, where there is room. */
  size: number;
  color?: string;
}

/** An amount for a narrow box. A long one gets smaller instead of sticking out. */
export function Amount({ cents, size, color = "var(--text-primary)" }: AmountProps) {
  const text = showMoney(cents);
  return (
    <span className="block w-full [container-type:inline-size]">
      <span className="block font-bold whitespace-nowrap" style={{ color, fontSize: `min(${size}rem, ${160 / text.length}cqi)`, lineHeight: `${size * 1.35}rem` }}>
        {text}
      </span>
    </span>
  );
}
