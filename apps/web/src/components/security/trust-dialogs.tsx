import { BRAND } from "@finance-tracker/shared";
import { Button } from "@/components/ui/button";
import { EditorialDialog } from "@/components/ui/dialog";

export type TrustDialogKind = "privacy" | "security" | null;

export interface TrustDialogsProps {
  activeDialog: TrustDialogKind;
  onClose: () => void;
  isAuthenticated?: boolean;
  onOpenSecuritySettings?: () => void;
}

/**
 * Shared accessible native `<dialog>` summaries for `Privacy` and
 * `Data & Security` used by both `LandingFooter` and `AppFooter`.
 */
export function TrustDialogs({
  activeDialog,
  onClose,
  isAuthenticated = false,
  onOpenSecuritySettings,
}: TrustDialogsProps) {
  return (
    <>
      <EditorialDialog
        open={activeDialog === "privacy"}
        onClose={onClose}
        title="Privacy"
        description={`How ${BRAND.name} handles your account and ledger entries.`}
      >
        <div className="space-y-4 text-sm leading-relaxed text-foreground">
          <div className="space-y-1">
            <h3 className="text-sm font-medium">No bank credentials collected</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {BRAND.name} works without connecting to your bank. You choose what
              balances, bills, and entries to record. No bank logins, card
              numbers, or account secrets are requested or stored.
            </p>
          </div>

          <div className="space-y-1 border-t border-border pt-3">
            <h3 className="text-sm font-medium">Minimal data and sub-processors</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              We store your email address, currency and payday preferences,
              masked network prefixes for session security (no full IP storage
              in session logs), and the entries you log. Optional Google Sign-In
              requests only{" "}
              <code className="tabular-mono text-xs text-foreground">
                openid
              </code>{" "}
              and{" "}
              <code className="tabular-mono text-xs text-foreground">
                email
              </code>
              . Infrastructure providers: <strong className="font-medium text-foreground">Render</strong>{" "}
              (app/API hosting and operational logs without emails or notes),{" "}
              <strong className="font-medium text-foreground">Supabase PostgreSQL</strong>{" "}
              (database storage), <strong className="font-medium text-foreground">Google Fonts</strong>{" "}
              (IBM Plex typeface delivery), optional{" "}
              <strong className="font-medium text-foreground">Google OAuth 2.0</strong>, and{" "}
              <strong className="font-medium text-foreground">Resend</strong>{" "}
              (password-recovery emails only, when enabled). We do not sell data
              or run advertising trackers.
            </p>
          </div>

          <div className="space-y-1 border-t border-border pt-3">
            <h3 className="text-sm font-medium">Your control and erasure</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Export a full JSON backup or spreadsheet CSV anytime from{" "}
              <strong className="font-medium text-foreground">
                Security &amp; preferences
              </strong>
              . Deleting your account immediately cascades and removes your
              profile, accounts, transactions, bills, budgets, sessions, OAuth
              links, two-factor secrets, recovery codes, password-reset tokens,
              and security activity events from the live database. If database
              point-in-time or daily backups are enabled on the hosting plan,
              deleted records age out automatically on Supabase&apos;s backup
              rotation schedule. Operational request logs retain only anonymous
              request IDs and route timing.
            </p>
          </div>

          <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
            {isAuthenticated && onOpenSecuritySettings && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  onClose();
                  onOpenSecuritySettings();
                }}
              >
                Open Security &amp; Export
              </Button>
            )}
            <Button type="button" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      </EditorialDialog>

      <EditorialDialog
        open={activeDialog === "security"}
        onClose={onClose}
        title="Data & Security"
        description="Hosting, encryption, recovery, and sign-in protection."
      >
        <div className="space-y-4 text-sm leading-relaxed text-foreground">
          <div className="space-y-1">
            <h3 className="text-sm font-medium">Hosting and encryption</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              The application and API run on{" "}
              <strong className="font-medium text-foreground">Render</strong>,
              with data stored in{" "}
              <strong className="font-medium text-foreground">
                Supabase PostgreSQL
              </strong>
              . Connections use HTTPS/TLS, API responses send{" "}
              <code className="tabular-mono text-xs text-foreground">
                Cache-Control: no-store
              </code>
              , and every database query is scoped strictly to your signed-in
              account with Row Level Security locking out direct public API
              access.
            </p>
          </div>

          <div className="space-y-1 border-t border-border pt-3">
            <h3 className="text-sm font-medium">Authentication, recovery, and sessions</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Sign in with email and password (hashed with{" "}
              <code className="tabular-mono text-xs text-foreground">
                argon2id
              </code>
              ) or optional{" "}
              <strong className="font-medium text-foreground">
                Google OAuth 2.0
              </strong>{" "}
              (<code className="tabular-mono text-xs text-foreground">openid</code>,{" "}
              <code className="tabular-mono text-xs text-foreground">email</code>).
              Sessions use hashed HTTP-only cookies and can be reviewed or
              revoked individually under Active sessions. When Resend email
              delivery is enabled, password resets use single-use, hashed links
              valid for 30 minutes, revoke all active sessions, and keep
              two-factor authentication active. Google-only accounts recover
              access directly through Google.
            </p>
          </div>

          <div className="space-y-1 border-t border-border pt-3">
            <h3 className="text-sm font-medium">Two-factor protection and backups</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Optional TOTP two-factor authentication encrypts secrets at rest
              with AES-256-GCM, prevents code replay, and provides 8 single-use
              hashed recovery codes you can regenerate inside Security. Portable
              JSON and CSV exports never include password hashes, session
              tokens, reset tokens, or two-factor secrets.
            </p>
          </div>

          <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
            {isAuthenticated && onOpenSecuritySettings && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  onClose();
                  onOpenSecuritySettings();
                }}
              >
                Manage Security &amp; 2FA
              </Button>
            )}
            <Button type="button" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      </EditorialDialog>
    </>
  );
}
