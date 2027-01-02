import { formatMinor } from "@finance-tracker/shared";

export interface PaydayMarginGaugeProps {
  marginPct: number;
  isNegative: boolean;
  isEmpty?: boolean;
  subtitle: string;
  ariaLabel: string;
}

const GAUGE_ARC_LENGTH = Math.PI * 66; // Semicircle radius 66

/**
 * Pure inline SVG semicircle gauge using Sanzo Wada Combination No. 199 tones.
 * Displays the unreserved Safe-to-Spend margin ratio with zero external libs.
 */
export function PaydayMarginGauge({
  marginPct,
  isNegative,
  isEmpty = false,
  subtitle,
  ariaLabel,
}: PaydayMarginGaugeProps) {
  const clampedPct =
    isEmpty || isNegative
      ? 0
      : Math.min(100, Math.max(0, Math.round(marginPct)));
  const dashOffset = GAUGE_ARC_LENGTH * (1 - clampedPct / 100);
  const strokeColor = isEmpty
    ? "var(--muted-foreground)"
    : isNegative || clampedPct <= 0
      ? "var(--destructive)"
      : clampedPct < 25
        ? "var(--warning)"
        : "var(--primary)";
  const valueTextClass = isEmpty
    ? "text-muted-foreground"
    : isNegative || clampedPct <= 0
      ? "text-destructive"
      : clampedPct < 25
        ? "text-warning"
        : "text-foreground";
  const displayValue = isEmpty ? "—" : isNegative ? "0%" : `${clampedPct}%`;

  return (
    <div className="flex flex-col items-center">
      <div className="relative w-full max-w-[200px]">
        <svg
          viewBox="0 0 180 102"
          className="h-auto w-full"
          role="img"
          aria-label={ariaLabel}
        >
          <path
            d="M 24 88 A 66 66 0 0 1 156 88"
            fill="none"
            strokeWidth="12"
            strokeLinecap="round"
            className="margin-gauge-track"
          />
          {!isEmpty && (
            <path
              d="M 24 88 A 66 66 0 0 1 156 88"
              fill="none"
              stroke={strokeColor}
              strokeWidth="12"
              strokeLinecap="round"
              strokeDasharray={GAUGE_ARC_LENGTH}
              strokeDashoffset={dashOffset}
              className="margin-gauge-fill"
            />
          )}
        </svg>
        <div className="pointer-events-none absolute inset-x-0 bottom-1 flex flex-col items-center text-center">
          <span
            aria-hidden="true"
            className={`tabular-mono text-2xl font-semibold tracking-tight ${valueTextClass}`}
          >
            {displayValue}
          </span>
        </div>
      </div>
      <p className="mt-1 text-center text-xs text-muted-foreground">{subtitle}</p>
    </div>
  );
}

export type ShareSegmentTone =
  | "primary"
  | "warning"
  | "destructive"
  | "primary-soft"
  | "muted";

export interface ShareSegment {
  id: string;
  label: string;
  valueMinor: number;
  sharePct: number;
  tone: ShareSegmentTone;
}

const SEGMENT_TONE_CLASSES: Record<ShareSegmentTone, string> = {
  primary: "bg-primary",
  warning: "bg-warning",
  destructive: "bg-destructive",
  "primary-soft": "bg-primary/55",
  muted: "bg-muted-foreground/45",
};

export interface SegmentedShareBarProps {
  segments: ReadonlyArray<ShareSegment>;
  ariaLabel: string;
  currency: string;
}

/**
 * Horizontal segmented allocation bar paired with an explicit semantic legend
 * so proportions never rely on color alone (WCAG 1.4.1).
 */
export function SegmentedShareBar({
  segments,
  ariaLabel,
  currency,
}: SegmentedShareBarProps) {
  const nonZeroSegments = segments.filter((seg) => seg.sharePct > 0);

  return (
    <div className="space-y-3">
      <div
        role="img"
        aria-label={ariaLabel}
        className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted"
      >
        {nonZeroSegments.map((seg) => (
          <div
            key={seg.id}
            className={`h-full first:rounded-l-full last:rounded-r-full ${SEGMENT_TONE_CLASSES[seg.tone]}`}
            style={{ width: `${seg.sharePct}%` }}
            title={`${seg.label}: ${formatMinor(seg.valueMinor, currency)} (${seg.sharePct}%)`}
          />
        ))}
      </div>

      <ul className="space-y-1.5 text-xs">
        {segments.map((seg) => (
          <li
            key={seg.id}
            className="flex items-center justify-between gap-3"
          >
            <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
              <span
                className={`inline-block h-2.5 w-2.5 shrink-0 rounded-[3px] ${SEGMENT_TONE_CLASSES[seg.tone]}`}
                aria-hidden="true"
              />
              <span className="truncate text-foreground">{seg.label}</span>
            </span>
            <span className="tabular-mono flex shrink-0 items-baseline gap-x-2 text-muted-foreground">
              <span className="font-medium text-foreground">
                {formatMinor(seg.valueMinor, currency)}
              </span>
              <span>{seg.sharePct}%</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface HatchedLimitBarProps {
  spentMinor: number;
  limitMinor: number;
  utilizationPct: number;
  tone: "calm" | "warn" | "over";
  ariaLabel: string;
  leftLabel: string;
  rightLabel: string;
}

const HATCHED_TONE_CLASSES: Record<"calm" | "warn" | "over", string> = {
  calm: "bar-hatched-primary",
  warn: "bar-hatched-warning",
  over: "bar-hatched-destructive",
};

/**
 * Diagonal hatched spending-limit progress bar paired with tabular endpoint
 * captions. Uses semantic `role="progressbar"` for assistive technologies.
 */
export function HatchedLimitBar({
  spentMinor: _spentMinor,
  limitMinor: _limitMinor,
  utilizationPct,
  tone,
  ariaLabel,
  leftLabel,
  rightLabel,
}: HatchedLimitBarProps) {
  const clampedPct = Math.min(100, Math.max(0, Math.round(utilizationPct)));

  return (
    <div className="space-y-2">
      <div
        role="progressbar"
        aria-valuenow={Math.max(0, Math.round(utilizationPct))}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={ariaLabel}
        className="h-3.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          className={`motion-data h-full w-full rounded-full ${HATCHED_TONE_CLASSES[tone]}`}
          style={{ transform: `translateX(${clampedPct - 100}%)` }}
        />
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-muted-foreground">
        <span className="tabular-mono font-medium text-foreground">
          {leftLabel}
        </span>
        <span className="tabular-mono">{rightLabel}</span>
      </div>
    </div>
  );
}
