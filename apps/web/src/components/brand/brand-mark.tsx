import { BRAND } from "@finance-tracker/shared";

export interface PaymarginLogoProps {
  variant?: "full" | "compact";
  className?: string;
  decorative?: boolean;
}

/**
 * Custom carved geometric Paymargin wordmark (`variant="full"`) and standalone
 * `m` monogram (`variant="compact"`). Zero external image assets; adapts to
 * Light, Dark, and Forced Colors modes via `currentColor`, `var(--primary)`,
 * and `var(--warning)`.
 */
export function PaymarginLogo({
  variant = "full",
  className,
  decorative = true,
}: PaymarginLogoProps) {
  const a11yProps = decorative
    ? { "aria-hidden": true as const }
    : { role: "img" as const, "aria-label": BRAND.name };

  if (variant === "compact") {
    return (
      <svg
        width={28}
        height={28}
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        preserveAspectRatio="xMidYMid meet"
        shapeRendering="geometricPrecision"
        className={className ?? "block h-7 w-7 shrink-0"}
        {...a11yProps}
      >
        {!decorative && <title>{BRAND.name}</title>}
        <rect x="3" y="6.5" width="3.2" height="15" rx="1.6" fill="currentColor" />
        <rect
          x="8"
          y="6.5"
          width="12"
          height="5.5"
          rx="1.8"
          fill="var(--primary)"
        />
        <rect
          x="12.4"
          y="14"
          width="3.2"
          height="7.5"
          rx="1.6"
          fill="var(--warning)"
        />
        <rect
          x="21.8"
          y="6.5"
          width="3.2"
          height="15"
          rx="1.6"
          fill="currentColor"
        />
      </svg>
    );
  }

  return (
    <svg
      width={132}
      height={30}
      viewBox="0 0 132 30"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      preserveAspectRatio="xMinYMid meet"
      shapeRendering="geometricPrecision"
      className={className ?? "block h-7 w-[123px] shrink-0"}
      {...a11yProps}
    >
      {!decorative && <title>{BRAND.name}</title>}
      {/* P */}
      <path
        d="M3.2 21V7.2h5.2a4.3 4.3 0 0 1 0 8.6H3.2"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* a */}
      <circle
        cx="22.4"
        cy="16.3"
        r="4.5"
        stroke="currentColor"
        strokeWidth="2.4"
      />
      <path
        d="M26.9 11.7V20.8"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* y (arms intersect exactly at 36.0, 20.8 to prevent lumpy double cap) */}
      <path
        d="M31.8 11.8L36 20.8"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M40 11.8L34.4 24.4Q33.7 26.1 32.2 26.1"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Carved geometric m (payday pillars + margin beam + reserved divider) */}
      <rect
        x="44.5"
        y="10.6"
        width="2.5"
        height="11.4"
        rx="1.25"
        fill="currentColor"
      />
      <rect
        x="48.5"
        y="10.6"
        width="16.4"
        height="4.2"
        rx="1.4"
        fill="var(--primary)"
      />
      <rect
        x="55.45"
        y="16.4"
        width="2.5"
        height="5.6"
        rx="1.25"
        fill="var(--warning)"
      />
      <rect
        x="66.4"
        y="10.6"
        width="2.5"
        height="11.4"
        rx="1.25"
        fill="currentColor"
      />
      {/* a */}
      <circle
        cx="77.8"
        cy="16.3"
        r="4.5"
        stroke="currentColor"
        strokeWidth="2.4"
      />
      <path
        d="M82.3 11.7V20.8"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* r */}
      <path
        d="M87.9 20.8V11.8"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M87.9 15.2a4.3 4.3 0 0 1 4.4-3.4h0.9"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* g */}
      <circle
        cx="102.1"
        cy="16.3"
        r="4.5"
        stroke="currentColor"
        strokeWidth="2.4"
      />
      <path
        d="M106.6 11.8V22.4a3.9 3.9 0 0 1-3.9 3.9h-1.8"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* i (accented square tittle) */}
      <rect
        x="111.7"
        y="10.8"
        width="2.4"
        height="11.2"
        rx="1.2"
        fill="currentColor"
      />
      <rect
        x="111.6"
        y="6.2"
        width="2.6"
        height="2.6"
        rx="0.8"
        fill="var(--primary)"
      />
      {/* n */}
      <path
        d="M118.9 20.8V11.8M118.9 16a4.3 4.3 0 0 1 8.6 0V20.8"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export type BrandMarkProps = Omit<PaymarginLogoProps, "variant">;

export function BrandMark(props: BrandMarkProps) {
  return <PaymarginLogo variant="compact" {...props} />;
}
