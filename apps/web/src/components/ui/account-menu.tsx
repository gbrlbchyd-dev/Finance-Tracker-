import { ChevronDown, LogOut, ShieldCheck } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { ICON_STROKE_WIDTH } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { MOTION_EXIT_MS, useAnimatedPresence } from "@/lib/motion";
import type { ThemePreference } from "@/lib/theme";

const THEME_OPTIONS: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export interface AccountMenuProps {
  email: string;
  defaultCurrency: string;
  theme: ThemePreference;
  routeKey: string;
  isSecurityActive: boolean;
  signingOut: boolean;
  onThemeChange: (next: ThemePreference) => void;
  onOpenSecurity: () => void;
  onSignOut: () => void;
}

function getAccountInitials(email: string): string {
  const local = email.split("@")[0]?.trim() ?? "";
  if (!local) return "PM";
  const [first, second] = local.split(/[._-]+/).filter(Boolean);
  if (first && second) {
    return `${first.charAt(0)}${second.charAt(0)}`.toUpperCase();
  }
  return local.slice(0, 2).toUpperCase();
}

function getAccountShortLabel(email: string): string {
  const local = email.split("@")[0]?.trim() ?? "";
  return local || email;
}

/**
 * Unified Account & Settings menu shared across mobile and desktop headers.
 * Consolidates Account summary, Appearance (`System` / `Light` / `Dark`),
 * `Security & preferences`, and visually separated `Sign out` behind a single
 * 44x44px trigger. Animates the container popover smoothly on open/close while
 * keeping inner button color transitions off so taps and theme flips never blink.
 * Calls `dismissImmediately()` before route changes so `app-header`'s View
 * Transition snapshot never captures a closing menu.
 */
export function AccountMenu({
  email,
  defaultCurrency,
  theme,
  routeKey,
  isSecurityActive,
  signingOut,
  onThemeChange,
  onOpenSecurity,
  onSignOut,
}: AccountMenuProps) {
  const [open, setOpen] = useState(false);
  const { mounted, dataState, dismissImmediately } = useAnimatedPresence(
    open,
    MOTION_EXIT_MS,
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const prevRouteKeyRef = useRef(routeKey);
  const panelId = useId();
  const headingId = useId();
  const initials = getAccountInitials(email);
  const shortLabel = getAccountShortLabel(email);

  // Only close when route actually changes externally (avoids redundant state
  // writes during flushSync view transitions when closed synchronously below).
  useEffect(() => {
    if (prevRouteKeyRef.current !== routeKey) {
      prevRouteKeyRef.current = routeKey;
      if (open || mounted) {
        dismissImmediately();
        setOpen(false);
      }
    }
  }, [routeKey, open, mounted, dismissImmediately]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target && containerRef.current && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label="Account and settings menu"
        onClick={() => setOpen((prev) => !prev)}
        className={`menu-hover-surface inline-flex min-h-11 min-w-11 touch-manipulation items-center justify-center gap-2 rounded-full border text-xs font-semibold tracking-tight lg:px-1.5 lg:pr-3 ${
          open || isSecurityActive
            ? "border-primary bg-primary-wash text-primary-text"
            : "border-border-control bg-surface text-foreground"
        }`}
      >
        <span
          aria-hidden="true"
          className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
            open || isSecurityActive ? "bg-primary/15 text-primary-text" : "bg-muted text-foreground"
          }`}
        >
          {initials}
        </span>
        <span className="hidden max-w-[14ch] truncate text-xs font-medium text-foreground lg:inline">
          {shortLabel}
        </span>
        <ChevronDown
          className={`motion-transform hidden h-3.5 w-3.5 shrink-0 text-muted-foreground lg:inline ${
            open ? "rotate-180" : ""
          }`}
          strokeWidth={ICON_STROKE_WIDTH}
          aria-hidden="true"
        />
      </button>

      {mounted && (
        <div
          id={panelId}
          data-state={dataState}
          aria-labelledby={headingId}
          className={cn(
            "motion-popover absolute top-[calc(100%+0.5rem)] right-0 z-40 w-[min(20rem,calc(100vw-2rem))] origin-top-right overflow-hidden rounded-lg border border-border bg-surface shadow-sm",
            dataState === "closed" && "pointer-events-none",
          )}
        >
          <div className="border-b border-border px-4 py-3">
            <p
              id={headingId}
              className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase"
            >
              Account
            </p>
            <p className="mt-0.5 truncate text-sm font-medium text-foreground">
              {email}
            </p>
            <p className="tabular-mono mt-0.5 text-[11px] text-muted-foreground">
              Base currency: {defaultCurrency}
            </p>
          </div>

          <div className="space-y-2 border-b border-border px-4 py-3">
            <p className="text-xs font-medium text-muted-foreground">
              Appearance
            </p>
            <fieldset className="grid w-full grid-cols-3 gap-0.5 rounded-lg border border-border-control bg-background p-0.5">
              <legend className="sr-only">Color theme</legend>
              {THEME_OPTIONS.map((option) => {
                const active = theme === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onThemeChange(option.value)}
                    className={
                      active
                        ? "inline-flex min-h-11 touch-manipulation items-center justify-center rounded-[6px] bg-primary px-2 text-xs font-medium text-primary-foreground"
                        : "nav-hover-text inline-flex min-h-11 touch-manipulation items-center justify-center rounded-[6px] px-2 text-xs font-medium text-muted-foreground"
                    }
                  >
                    {option.label}
                  </button>
                );
              })}
            </fieldset>
          </div>

          <div className="p-1.5">
            <button
              type="button"
              aria-current={isSecurityActive ? "page" : undefined}
              onClick={() => {
                dismissImmediately();
                setOpen(false);
                onOpenSecurity();
              }}
              className={`flex min-h-11 w-full touch-manipulation items-center gap-3 rounded-lg px-3 text-left text-sm ${
                isSecurityActive
                  ? "bg-primary-wash font-semibold text-primary-text"
                  : "menu-hover-surface font-medium text-foreground"
              }`}
            >
              <ShieldCheck
                className="h-[18px] w-[18px] shrink-0"
                strokeWidth={isSecurityActive ? 2.15 : ICON_STROKE_WIDTH}
                aria-hidden="true"
              />
              <span>Security &amp; preferences</span>
            </button>
          </div>

          <div className="border-t border-border p-1.5">
            <button
              type="button"
              disabled={signingOut}
              onClick={() => {
                dismissImmediately();
                setOpen(false);
                onSignOut();
              }}
              className="menu-hover-danger flex min-h-11 w-full touch-manipulation items-center gap-3 rounded-lg px-3 text-left text-sm font-medium text-destructive disabled:opacity-50"
            >
              <LogOut
                className="h-[18px] w-[18px] shrink-0"
                strokeWidth={ICON_STROKE_WIDTH}
                aria-hidden="true"
              />
              <span>{signingOut ? "Signing out…" : "Sign out"}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
