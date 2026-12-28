import { LogOut, ShieldCheck } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { ICON_STROKE_WIDTH } from "@/components/ui/icons";
import type { ThemePreference } from "@/lib/theme";

const THEME_OPTIONS: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export interface MobileAccountMenuProps {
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

/**
 * Compact mobile header account/settings menu (`lg:hidden`) consolidating
 * Appearance, Security & preferences, and visually separated Sign out behind
 * a single 44x44px trigger to prevent accidental sign-outs.
 */
export function MobileAccountMenu({
  email,
  defaultCurrency,
  theme,
  routeKey,
  isSecurityActive,
  signingOut,
  onThemeChange,
  onOpenSecurity,
  onSignOut,
}: MobileAccountMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const headingId = useId();
  const initials = getAccountInitials(email);

  useEffect(() => {
    setOpen(false);
  }, [routeKey]);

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
    <div ref={containerRef} className="relative lg:hidden">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label="Account and settings menu"
        onClick={() => setOpen((prev) => !prev)}
        className={`motion-crisp inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border text-xs font-semibold tracking-tight ${
          open || isSecurityActive
            ? "border-primary bg-primary-wash text-primary-text"
            : "border-border-control bg-surface text-foreground hover:bg-muted"
        }`}
      >
        <span aria-hidden="true">{initials}</span>
      </button>

      {open && (
        <div
          id={panelId}
          aria-labelledby={headingId}
          className="reveal-discrete absolute top-[calc(100%+0.5rem)] right-0 z-40 w-[min(20rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-surface shadow-[0_14px_34px_-12px_rgba(20,20,19,0.22)]"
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
                        ? "motion-crisp inline-flex min-h-11 items-center justify-center rounded-[6px] bg-primary px-2 text-xs font-medium text-primary-foreground"
                        : "motion-crisp inline-flex min-h-11 items-center justify-center rounded-[6px] px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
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
                setOpen(false);
                onOpenSecurity();
              }}
              className={`motion-crisp flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm ${
                isSecurityActive
                  ? "bg-primary-wash font-semibold text-primary-text"
                  : "font-medium text-foreground hover:bg-muted"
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
                setOpen(false);
                onSignOut();
              }}
              className="motion-crisp flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium text-destructive hover:bg-destructive-wash disabled:opacity-50"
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
