import { BRAND } from "@finance-tracker/shared";

export interface BrandMarkProps {
  className?: string;
  decorative?: boolean;
}

/**
 * Original geometric Paymargin mark:
 * Two payday tick marks in ink (`currentColor`), a Deep Lyons Blue Safe-to-Spend
 * margin block (`var(--primary)`), and a Light Brownish Olive reserved-bills
 * notch (`var(--warning)`). Zero external assets; adapts to Light, Dark, and
 * Forced Colors modes.
 */
export function BrandMark({
  className = "h-7 w-7",
  decorative = true,
}: BrandMarkProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden={decorative ? "true" : undefined}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : BRAND.name}
    >
      {!decorative && <title>{BRAND.name}</title>}
      <rect
        x="2"
        y="3"
        width="2.5"
        height="18"
        rx="1.25"
        fill="currentColor"
      />
      <rect
        x="19.5"
        y="3"
        width="2.5"
        height="18"
        rx="1.25"
        fill="currentColor"
      />
      <rect
        x="6.5"
        y="7"
        width="11"
        height="5.5"
        rx="1.5"
        fill="var(--primary)"
      />
      <rect
        x="6.5"
        y="14.5"
        width="6.5"
        height="2.5"
        rx="1.25"
        fill="var(--warning)"
      />
    </svg>
  );
}
