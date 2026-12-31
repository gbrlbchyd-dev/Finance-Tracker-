import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cn } from "@/lib/cn";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface SegmentedOption<T extends string = string> {
  value: T;
  label: string;
  mono?: boolean;
}

export interface SegmentedControlProps<T extends string = string> {
  ariaLabel: string;
  value: T;
  options: ReadonlyArray<SegmentedOption<T>>;
  onChange: (value: T) => void;
  /**
   * `"equal"` uses a pure CSS grid with `translateX(activeIndex * 100%)` (zero JS measurement).
   * `"scroll"` keeps variable-width options on one row (`overflow-x-auto`) and slides via
   * `translate3d(left, 0, 0)` without animating `width`.
   */
  layout?: "equal" | "scroll";
  /** Optional min-width / display classes on the outer container. */
  className?: string;
  /** Extra classes for each button item (e.g., padding or min-width). */
  buttonClassName?: string;
}

const EQUAL_GRID_COLS: Record<number, string> = {
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4",
  5: "grid-cols-5",
};

/**
 * Calm, zero-dependency accessible segmented control with a compositor-only
 * sliding cobalt indicator (`transform: translate3d(...)`, never animating `width`).
 */
export function SegmentedControl<T extends string = string>({
  ariaLabel,
  value,
  options,
  onChange,
  layout = "equal",
  className,
  buttonClassName,
}: SegmentedControlProps<T>) {
  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );

  const trackRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [scrollIndicator, setScrollIndicator] = useState<{
    left: number;
    width: number;
    ready: boolean;
  }>({ left: 0, width: 0, ready: false });

  const measureScrollIndicator = useCallback((): void => {
    if (layout !== "scroll") {
      return;
    }
    const target = buttonRefs.current[activeIndex];
    if (!target) {
      return;
    }
    setScrollIndicator({
      left: target.offsetLeft,
      width: target.offsetWidth,
      ready: true,
    });
  }, [activeIndex, layout]);

  useIsomorphicLayoutEffect(() => {
    if (layout !== "scroll") {
      return;
    }
    measureScrollIndicator();
    if (typeof ResizeObserver === "undefined" || !trackRef.current) {
      return;
    }
    const observer = new ResizeObserver(() => {
      measureScrollIndicator();
    });
    observer.observe(trackRef.current);
    return () => observer.disconnect();
  }, [layout, measureScrollIndicator, options.length]);

  if (layout === "scroll") {
    return (
      <div
        role="group"
        aria-label={ariaLabel}
        className={cn(
          "max-w-full overflow-x-auto overscroll-x-contain rounded-lg border border-border-control bg-background p-0.5",
          className,
        )}
      >
        <div
          ref={trackRef}
          className="relative inline-flex min-w-max items-center gap-0.5"
        >
          {scrollIndicator.ready && (
            <span
              aria-hidden="true"
              className="motion-pill-indicator pointer-events-none absolute top-0 bottom-0 left-0 rounded-[6px] bg-primary"
              style={{
                width: `${scrollIndicator.width}px`,
                transform: `translate3d(${scrollIndicator.left}px, 0, 0)`,
              }}
            />
          )}

          {options.map((option, index) => {
            const active = option.value === value;
            return (
              <button
                key={option.value}
                ref={(el) => {
                  buttonRefs.current[index] = el;
                }}
                type="button"
                aria-pressed={active}
                onClick={() => onChange(option.value)}
                className={cn(
                  "motion-crisp relative z-10 inline-flex min-h-11 shrink-0 touch-manipulation items-center justify-center rounded-[6px] px-3 text-xs font-medium whitespace-nowrap motion-safe:active:scale-[0.98]",
                  option.mono && "tabular-mono",
                  active
                    ? scrollIndicator.ready
                      ? "text-primary-foreground"
                      : "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                  buttonClassName,
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  const colCount = Math.max(1, options.length);
  const gridColsClass = EQUAL_GRID_COLS[colCount] ?? "grid-cols-3";
  const indicatorWidthPct = `${100 / colCount}%`;

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        "relative grid rounded-lg border border-border-control bg-background p-0.5",
        gridColsClass,
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0.5"
      >
        <span
          className="motion-pill-indicator block h-full rounded-[6px] bg-primary"
          style={{
            width: indicatorWidthPct,
            transform: `translate3d(${activeIndex * 100}%, 0, 0)`,
          }}
        />
      </div>

      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              "motion-crisp relative z-10 inline-flex min-h-11 min-w-11 touch-manipulation items-center justify-center rounded-[6px] px-2.5 text-xs font-medium whitespace-nowrap motion-safe:active:scale-[0.98]",
              option.mono && "tabular-mono",
              active
                ? "text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
              buttonClassName,
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
