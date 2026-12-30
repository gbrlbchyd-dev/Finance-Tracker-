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
            <h3 className="text-sm font-medium">Minimal account information</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              We store only your email address, currency and payday preferences,
              and the entries you log. If you choose optional Google Sign-In, we
              request only basic profile and email verification (
              <code className="tabular-mono text-[11px] text-foreground">
                openid
              </code>
              ,{" "}
              <code className="tabular-mono text-[11px] text-foreground">
                email
              </code>
              ,{" "}
              <code className="tabular-mono text-[11px] text-foreground">
                profile
              </code>
              ). We do not sell data or run advertising trackers.
            </p>
          </div>

          <div className="space-y-1 border-t border-border pt-3">
            <h3 className="text-sm font-medium">Your control and deletion</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Export a complete JSON backup or spreadsheet CSV anytime from{" "}
              <strong className="font-medium text-foreground">
                Security &amp; preferences
              </strong>
              . Delete individual accounts, transactions, bills, budgets, or
              your entire account profile directly inside{" "}
              <strong className="font-medium text-foreground">
                Security &amp; preferences
              </strong>{" "}
              (export a JSON backup first if you want a local copy).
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
        description="Hosting, encryption, and sign-in protection."
      >
        <div className="space-y-4 text-sm leading-relaxed text-foreground">
          <div className="space-y-1">
            <h3 className="text-sm font-medium">Hosting and storage</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              The application and API run on{" "}
              <strong className="font-medium text-foreground">Render</strong>,
              with data stored in{" "}
              <strong className="font-medium text-foreground">
                Supabase PostgreSQL
              </strong>
              . Traffic between your browser, Render, and Supabase is encrypted
              in transit with HTTPS/TLS. Every query is scoped strictly to your
              signed-in account.
            </p>
          </div>

          <div className="space-y-1 border-t border-border pt-3">
            <h3 className="text-sm font-medium">Authentication</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Sign in with email and password (hashed with{" "}
              <code className="tabular-mono text-[11px] text-foreground">
                argon2id
              </code>
              ) or optional{" "}
              <strong className="font-medium text-foreground">
                Google OAuth 2.0
              </strong>{" "}
              for basic profile and email verification. Sessions use HTTP-only
              cookies, and optional two-factor authentication (TOTP with
              single-use recovery codes) is available in Security.
            </p>
          </div>

          <div className="space-y-1 border-t border-border pt-3">
            <h3 className="text-sm font-medium">Backups and portability</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Download portable JSON or CSV exports anytime for an offline copy.
              Exports exclude password hashes, session tokens, and two-factor
              secrets.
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
