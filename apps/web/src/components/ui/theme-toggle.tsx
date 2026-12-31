import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { ICON_STROKE_WIDTH } from "@/components/ui/icons";
import { resolveEffectiveTheme, type ThemePreference } from "@/lib/theme";

const THEME_OPTIONS: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export interface ThemeToggleButtonProps {
  theme: ThemePreference;
  onChange: (next: ThemePreference) => void;
}

/**
 * Icon-only header theme switch (Modern Web Guidance `dark-mode-toggle`):
 * toggles between System default and the opposite explicit scheme while
 * keeping full 44x44px hit area and unambiguous accessible naming.
 */
export function ThemeToggleButton({ theme, onChange }: ThemeToggleButtonProps) {
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false
      : false,
  );

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = (event: MediaQueryListEvent): void => {
      setSystemDark(event.matches);
    };
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);

  const resolved =
    theme === "system" ? (systemDark ? "dark" : "light") : resolveEffectiveTheme(theme);
  const nextLabel =
    resolved === "dark" ? "Switch to light theme" : "Switch to dark theme";

  const handleToggle = (): void => {
    const nextScheme: "light" | "dark" = resolved === "dark" ? "light" : "dark";
    const systemScheme: "light" | "dark" = systemDark ? "dark" : "light";
    onChange(nextScheme === systemScheme ? "system" : nextScheme);
  };

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-label={nextLabel}
      title={nextLabel}
      className="motion-button inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border-control bg-surface text-foreground hover:bg-muted motion-safe:active:scale-[0.98]"
    >
      <span className="motion-theme-icon" aria-hidden="true">
        <span
          className="motion-theme-layer"
          data-active={resolved === "dark" ? "true" : "false"}
        >
          <Sun className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} />
        </span>
        <span
          className="motion-theme-layer"
          data-active={resolved !== "dark" ? "true" : "false"}
        >
          <Moon className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} />
        </span>
      </span>
    </button>
  );
}

export interface ThemePreferenceSelectorProps {
  theme: ThemePreference;
  onChange: (next: ThemePreference) => void;
}

/**
 * Explicit 3-way theme selector (`System` / `Light` / `Dark`) for the
 * Security & Preferences settings screen.
 */
export function ThemePreferenceSelector({
  theme,
  onChange,
}: ThemePreferenceSelectorProps) {
  return (
    <section
      aria-labelledby="appearance-heading"
      className="space-y-4 border-t border-border pt-6"
    >
      <div className="space-y-1">
        <h2
          id="appearance-heading"
          className="text-lg font-semibold tracking-tight text-foreground"
        >
          Appearance
        </h2>
        <p className="text-xs text-muted-foreground">
          Choose light warm paper, neutral dark mode, or follow your device setting.
        </p>
      </div>

      <fieldset className="inline-flex rounded-md border border-border-control bg-surface p-0.5">
        <legend className="sr-only">Color theme</legend>
        {THEME_OPTIONS.map((option) => {
          const active = theme === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(option.value)}
              className={
                active
                  ? "motion-crisp min-h-11 rounded-[5px] bg-primary px-4 text-sm font-medium text-primary-foreground"
                  : "motion-crisp min-h-11 rounded-[5px] px-4 text-sm font-medium text-muted-foreground hover:text-foreground"
              }
            >
              {option.label}
            </button>
          );
        })}
      </fieldset>
    </section>
  );
}
