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
          fill="var(--primary-text)"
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
      width={122}
      height={30}
      viewBox="0 0 122 30"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      preserveAspectRatio="xMinYMid meet"
      shapeRendering="geometricPrecision"
      className={className ?? "block h-7 w-[114px] shrink-0"}
      {...a11yProps}
    >
      {!decorative && <title>{BRAND.name}</title>}
      {/* P */}
      <path
        d="M3.2 20.8V7.2h5a4.3 4.3 0 0 1 0 8.6H3.2"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* a */}
      <circle
        cx="21.4"
        cy="16.3"
        r="4.5"
        stroke="currentColor"
        strokeWidth="2.4"
      />
      <path
        d="M25.9 11.8V20.8"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* y (arms intersect exactly at 35.0, 20.8) */}
      <path
        d="M30.8 11.8L35 20.8"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M39 11.8L33.4 24.4Q32.7 26.1 31.2 26.1"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Carved continuous geometric m (uniform 2.4 stroke, zero detached slices) */}
      <path
        d="M44.2 20.8V11.8M44.2 15.6a3.8 3.8 0 0 1 7.6 0v5.2M51.8 15.6a3.8 3.8 0 0 1 7.6 0v5.2"
        stroke="var(--primary-text)"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* a */}
      <circle
        cx="68.9"
        cy="16.3"
        r="4.5"
        stroke="currentColor"
        strokeWidth="2.4"
      />
      <path
        d="M73.4 11.8V20.8"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* r */}
      <path
        d="M79 20.8V11.8M79 15.2a4.1 3.4 0 0 1 4.1-3.4h0.7"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* g */}
      <circle
        cx="93.2"
        cy="16.3"
        r="4.5"
        stroke="currentColor"
        strokeWidth="2.4"
      />
      <path
        d="M97.7 11.8V22.4a3.9 3.9 0 0 1-3.9 3.9h-1.8"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* i (accented square tittle) */}
      <path
        d="M103.5 11.8V20.8"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <rect
        x="102.2"
        y="6.3"
        width="2.6"
        height="2.6"
        rx="0.8"
        fill="var(--primary-text)"
      />
      {/* n */}
      <path
        d="M109.7 20.8V11.8M109.7 15.8a4.1 4 0 0 1 8.2 0V20.8"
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
