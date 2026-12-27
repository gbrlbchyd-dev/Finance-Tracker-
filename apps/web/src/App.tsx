import type { HealthResponse } from "@finance-tracker/shared";
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { fetchHealth } from "@/lib/api";
import {
  applyThemePreference,
  getStoredTheme,
  subscribeToThemeStorage,
  type ThemePreference,
} from "@/lib/theme";

type HealthState =
  | { kind: "checking"; isSlow: boolean }
  | { kind: "ready"; data: HealthResponse }
  | { kind: "error"; message: string };

const THEME_OPTIONS: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function App() {
  const [health, setHealth] = useState<HealthState>({
    kind: "checking",
    isSlow: false,
  });
  const [theme, setTheme] = useState<ThemePreference>(() => getStoredTheme());

  const runHealthCheck = useCallback((signal?: AbortSignal) => {
    setHealth({ kind: "checking", isSlow: false });
    fetchHealth({
      signal,
      onSlowServer: () => {
        setHealth((prev) =>
          prev.kind === "checking" ? { kind: "checking", isSlow: true } : prev,
        );
      },
    })
      .then((data) => {
        if (!signal?.aborted) {
          setHealth({ kind: "ready", data });
        }
      })
      .catch(() => {
        if (!signal?.aborted) {
          setHealth({
            kind: "error",
            message:
              "Could not reach the API service right now. It may still be starting up.",
          });
        }
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    runHealthCheck(controller.signal);
    return () => controller.abort();
  }, [runHealthCheck]);

  useEffect(() => {
    return subscribeToThemeStorage((next) => setTheme(next));
  }, []);

  const handleThemeChange = (next: ThemePreference): void => {
    setTheme(next);
    applyThemePreference(next);
  };

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <div className="mx-auto flex w-full max-w-2xl flex-col px-5 py-8 sm:px-8 sm:py-12">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-5">
          <div>
            <p className="text-sm font-semibold tracking-tight text-foreground">
              Finance Tracker
            </p>
            <p className="text-sm text-muted-foreground">
              Safe-to-Spend ledger
            </p>
          </div>

          <details className="relative">
            <summary className="motion-crisp inline-flex min-h-11 cursor-pointer list-none items-center rounded-md border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-muted">
              Appearance
            </summary>
            <fieldset className="mt-2 flex flex-wrap gap-1 border-t border-border pt-2 sm:absolute sm:right-0 sm:z-10 sm:mt-1 sm:w-56 sm:rounded-md sm:border sm:bg-surface sm:p-2">
              <legend className="sr-only">Color theme</legend>
              {THEME_OPTIONS.map((option) => {
                const active = theme === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleThemeChange(option.value)}
                    className={
                      active
                        ? "motion-crisp min-h-11 flex-1 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground"
                        : "motion-crisp min-h-11 flex-1 rounded-md px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                    }
                  >
                    {option.label}
                  </button>
                );
              })}
            </fieldset>
          </details>
        </header>

        <main className="flex flex-1 flex-col gap-10 py-10">
          <section aria-labelledby="overview-heading" className="space-y-4">
            <h1
              id="overview-heading"
              className="text-3xl font-semibold tracking-tight sm:text-4xl"
            >
              Know what you can spend before payday.
            </h1>
            <p className="max-w-[60ch] text-base text-muted-foreground">
              This workspace foundation is live. Authentication, progressive
              setup, accounts, paired transfers, recurring bills, and your
              Safe-to-Spend dashboard follow in upcoming slices.
            </p>
            <div className="border-t border-b py-4">
              <p className="text-sm text-muted-foreground">Core formula</p>
              <p className="tabular-mono mt-1 text-sm text-foreground sm:text-base">
                Safe-to-Spend = Liquid Balance − Bills Due Before Payday
              </p>
            </div>
          </section>

          <section aria-labelledby="health-heading" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="health-heading" className="text-lg font-semibold">
                System status
              </h2>
              <Button
                variant="outline"
                size="sm"
                onClick={() => runHealthCheck()}
                disabled={health.kind === "checking"}
              >
                <RefreshCw
                  className={
                    health.kind === "checking"
                      ? "h-4 w-4 animate-spin"
                      : "h-4 w-4"
                  }
                  aria-hidden="true"
                />
                Recheck
              </Button>
            </div>

            <div
              className="divide-y divide-border border-t border-b"
              aria-live="polite"
            >
              {health.kind === "checking" && (
                <div className="py-4">
                  <p className="text-sm font-medium text-foreground">
                    {health.isSlow
                      ? "Waking up server… this takes a few seconds on first load."
                      : "Checking API and database connectivity…"}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Render free-tier instances sleep after inactivity.
                  </p>
                </div>
              )}

              {health.kind === "error" && (
                <div className="py-4">
                  <p className="text-sm font-medium text-destructive">
                    API unreachable
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {health.message}
                  </p>
                </div>
              )}

              {health.kind === "ready" && (
                <>
                  <div className="flex items-baseline justify-between gap-4 py-3.5">
                    <span className="text-sm text-muted-foreground">
                      API status
                    </span>
                    <span
                      className={
                        health.data.status === "ok"
                          ? "tabular-mono text-sm font-medium text-foreground"
                          : "tabular-mono text-sm font-medium text-warning"
                      }
                    >
                      {health.data.status}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-4 py-3.5">
                    <span className="text-sm text-muted-foreground">
                      PostgreSQL
                    </span>
                    <span
                      className={
                        health.data.database.status === "connected"
                          ? "tabular-mono text-sm font-medium text-foreground"
                          : "tabular-mono text-sm font-medium text-destructive"
                      }
                    >
                      {health.data.database.status === "connected"
                        ? `connected (${health.data.database.latencyMs} ms)`
                        : "unreachable"}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-4 py-3.5">
                    <span className="text-sm text-muted-foreground">
                      Checked at (UTC)
                    </span>
                    <span className="tabular-mono text-sm text-foreground">
                      {health.data.timestamp}
                    </span>
                  </div>
                </>
              )}
            </div>
          </section>
        </main>

        <footer className="border-t pt-5 text-sm text-muted-foreground">
          <p>Slice 1 walking skeleton · Encrypted in transit · No bank credentials required</p>
        </footer>
      </div>
    </div>
  );
}
