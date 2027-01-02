import type {
  SecurityEvent,
  SecurityEventType,
  SessionInfo,
} from "@finance-tracker/shared";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { InlineNotice } from "@/components/ui/inline-notice";
import {
  ApiClientError,
  listSecurityEvents,
  listSessions,
  revokeOtherSessions,
  revokeSessionById,
} from "@/lib/api";

const EVENT_LABELS: Record<SecurityEventType, string> = {
  login_success: "Signed in",
  login_failed: "Failed sign-in attempt",
  mfa_failed: "Failed two-factor verification",
  password_changed: "Password changed",
  password_reset_requested: "Password reset requested",
  password_reset_completed: "Password reset completed",
  totp_enabled: "Two-factor authentication turned on",
  totp_disabled: "Two-factor authentication turned off",
  recovery_codes_regenerated: "Recovery codes regenerated",
  sessions_revoked: "Other sessions signed out",
  export_downloaded: "Data export downloaded",
  backup_imported: "JSON backup restored",
};

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export interface SessionsActivityPanelProps {
  initialSessions?: SessionInfo[];
  initialEvents?: SecurityEvent[];
}

export function SessionsActivityPanel({
  initialSessions,
  initialEvents,
}: SessionsActivityPanelProps = {}) {
  const [sessions, setSessions] = useState<SessionInfo[]>(initialSessions ?? []);
  const [events, setEvents] = useState<SecurityEvent[]>(initialEvents ?? []);
  const [loading, setLoading] = useState(
    initialSessions === undefined && initialEvents === undefined,
  );
  const [busyId, setBusyId] = useState<string | "others" | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [sessionsRes, eventsRes] = await Promise.all([
        listSessions(),
        listSecurityEvents(),
      ]);
      setSessions(sessionsRes.sessions);
      setEvents(eventsRes.events);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not load sessions and activity right now.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialSessions !== undefined || initialEvents !== undefined) {
      return;
    }
    void loadData();
  }, [initialEvents, initialSessions, loadData]);

  const otherCount = sessions.filter((s) => !s.isCurrent).length;

  const handleRevokeOthers = async (): Promise<void> => {
    setBusyId("others");
    setError(null);
    setStatus(null);
    try {
      const result = await revokeOtherSessions();
      setStatus(
        result.revokedCount === 0
          ? "No other active sessions found."
          : result.revokedCount === 1
            ? "Signed out 1 other device."
            : `Signed out ${result.revokedCount} other devices.`,
      );
      await loadData();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not sign out other devices right now.",
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeOne = async (sessionId: string): Promise<void> => {
    setBusyId(sessionId);
    setError(null);
    setStatus(null);
    try {
      await revokeSessionById(sessionId);
      setStatus("Session signed out.");
      await loadData();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not sign out that session right now.",
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <section
        aria-labelledby="active-sessions-heading"
        className="space-y-4 border-t border-border pt-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2
              id="active-sessions-heading"
              className="text-lg font-semibold tracking-tight text-foreground"
            >
              Active sessions
            </h2>
            <p className="text-xs text-muted-foreground">
              Devices currently signed in to your account. IP addresses are masked to a coarse prefix.
            </p>
          </div>
          {otherCount > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busyId !== null}
              onClick={() => void handleRevokeOthers()}
            >
              {busyId === "others" ? "Signing out…" : "Sign out other devices"}
            </Button>
          )}
        </div>

        {error && <InlineNotice tone="error">{error}</InlineNotice>}
        {status && <InlineNotice tone="info">{status}</InlineNotice>}

        {loading ? (
          <p className="border-t border-b border-border py-4 text-sm text-muted-foreground">
            Loading active sessions…
          </p>
        ) : sessions.length === 0 ? (
          <div className="rounded-lg border border-border bg-surface p-6">
            <p className="text-sm font-medium text-foreground">No active sessions listed</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Active device sessions appear here after signing in.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border border-t border-b border-border">
            {sessions.map((session) => (
              <li
                key={session.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium text-foreground">
                      {session.deviceLabel}
                    </p>
                    {session.isCurrent && (
                      <span className="rounded border border-primary/40 bg-primary-wash px-1.5 py-0.5 text-xs font-medium text-primary-text">
                        This device
                      </span>
                    )}
                  </div>
                  <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
                    <span className="tabular-mono">
                      Last active {formatTimestamp(session.lastSeenAt)}
                    </span>
                    {session.ipHint && (
                      <span className="tabular-mono">{session.ipHint}</span>
                    )}
                  </p>
                </div>

                {!session.isCurrent && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busyId !== null}
                    onClick={() => void handleRevokeOne(session.id)}
                  >
                    {busyId === session.id ? "Signing out…" : "Sign out"}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        aria-labelledby="security-activity-heading"
        className="space-y-4 border-t border-border pt-6"
      >
        <div className="space-y-1">
          <h2
            id="security-activity-heading"
            className="text-lg font-semibold tracking-tight text-foreground"
          >
            Recent security activity
          </h2>
          <p className="text-xs text-muted-foreground">
            Shows up to 25 recent sign-in, password, two-factor, session, and backup events from the last 90 days.
          </p>
        </div>

        {loading ? (
          <p className="border-t border-b border-border py-4 text-sm text-muted-foreground">
            Loading recent activity…
          </p>
        ) : events.length === 0 ? (
          <div className="rounded-lg border border-border bg-surface p-6">
            <p className="text-sm font-medium text-foreground">
              No recorded security events yet
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              New sign-ins, password changes, exports, and two-factor updates appear here.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border border-t border-b border-border">
            {events.map((event) => (
              <li
                key={event.id}
                className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium text-foreground">
                    {EVENT_LABELS[event.eventType]}
                  </p>
                  <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
                    <span>{event.deviceLabel}</span>
                    {event.ipHint && (
                      <span className="tabular-mono">{event.ipHint}</span>
                    )}
                  </p>
                </div>
                <time
                  dateTime={event.createdAt}
                  className="tabular-mono shrink-0 text-xs text-muted-foreground"
                >
                  {formatTimestamp(event.createdAt)}
                </time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
