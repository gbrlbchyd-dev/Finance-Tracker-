import { BRAND } from "@finance-tracker/shared";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { EditorialDialog } from "@/components/ui/dialog";

type TrustDialogKind = "privacy" | "security" | null;

export interface TrustFooterLinksProps {
  isAuthenticated?: boolean;
  onOpenSecuritySettings?: () => void;
}

/**
 * Quiet editorial footer links (`Privacy` and `Data & Security`) opening
 * plain-language native `<dialog>` summaries of hosting, authentication,
 * and user data control.
 */
export function TrustFooterLinks({
  isAuthenticated = false,
  onOpenSecuritySettings,
}: TrustFooterLinksProps) {
  const [activeDialog, setActiveDialog] = useState<TrustDialogKind>(null);

  const closeDialog = (): void => setActiveDialog(null);

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
        <button
          type="button"
          onClick={() => setActiveDialog("privacy")}
          className="motion-crisp inline-flex min-h-11 items-center rounded-md px-2 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          Privacy
        </button>
        <span aria-hidden="true" className="text-border">
          ·
        </span>
        <button
          type="button"
          onClick={() => setActiveDialog("security")}
          className="motion-crisp inline-flex min-h-11 items-center rounded-md px-2 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          Data &amp; Security
        </button>
      </div>

      <EditorialDialog
        open={activeDialog === "privacy"}
        onClose={closeDialog}
        title="Privacy"
        description={`How ${BRAND.name} handles your personal and financial records.`}
      >
        <div className="space-y-4 text-sm leading-relaxed text-foreground">
          <div className="space-y-1">
            <h3 className="text-sm font-medium">No bank credentials collected</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {BRAND.name} works without connecting to your bank. You choose what
              balances, bills, and transactions to record—no bank logins, card
              numbers, or account secrets are ever requested or stored.
            </p>
          </div>

          <div className="space-y-1 border-t border-border pt-3">
            <h3 className="text-sm font-medium">Minimal account information</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              We store only your email address, currency and payday preferences,
              and the entries you log. If you choose optional Google Sign-In, we
              request only basic profile/email verification (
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
              ). We never sell data or run advertising trackers.
            </p>
          </div>

          <div className="space-y-1 border-t border-border pt-3">
            <h3 className="text-sm font-medium">Your control &amp; deletion</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Export a complete JSON backup or spreadsheet CSV anytime from{" "}
              <strong className="font-medium text-foreground">
                Security &amp; preferences
              </strong>
              . You can delete individual accounts, transactions, bills, and
              budgets directly inside the app. To permanently remove your entire
              account profile, export your backup first and contact the
              deployment administrator (or delete your row in Supabase).
            </p>
          </div>

          <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
            {isAuthenticated && onOpenSecuritySettings && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  closeDialog();
                  onOpenSecuritySettings();
                }}
              >
                Open Security &amp; Export
              </Button>
            )}
            <Button type="button" size="sm" onClick={closeDialog}>
              Close
            </Button>
          </div>
        </div>
      </EditorialDialog>

      <EditorialDialog
        open={activeDialog === "security"}
        onClose={closeDialog}
        title="Data & Security"
        description="Plain-language overview of hosting, encryption, and sign-in protection."
      >
        <div className="space-y-4 text-sm leading-relaxed text-foreground">
          <div className="space-y-1">
            <h3 className="text-sm font-medium">Hosting &amp; Storage</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              The application and API are hosted on{" "}
              <strong className="font-medium text-foreground">Render</strong>,
              and your data is stored in{" "}
              <strong className="font-medium text-foreground">
                Supabase PostgreSQL
              </strong>
              . All traffic between your browser, Render, and Supabase is
              encrypted in transit with HTTPS/TLS. Every query is scoped strictly
              to your authenticated account.
            </p>
          </div>

          <div className="space-y-1 border-t border-border pt-3">
            <h3 className="text-sm font-medium">Authentication</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Sign in with email and password (protected using memory-hard{" "}
              <code className="tabular-mono text-[11px] text-foreground">
                argon2id
              </code>{" "}
              hashing) or optional{" "}
              <strong className="font-medium text-foreground">
                Google OAuth 2.0
              </strong>{" "}
              (basic profile/email only, no bank credentials). Sessions use
              HTTP-only cookies, and optional two-factor authentication (TOTP
              with single-use recovery codes) is available anytime.
            </p>
          </div>

          <div className="space-y-1 border-t border-border pt-3">
            <h3 className="text-sm font-medium">Backups &amp; portability</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Download portable JSON or CSV exports whenever you want an offline
              copy. Exports never include password hashes, session tokens, or
              two-factor secrets.
            </p>
          </div>

          <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
            {isAuthenticated && onOpenSecuritySettings && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  closeDialog();
                  onOpenSecuritySettings();
                }}
              >
                Manage Security &amp; 2FA
              </Button>
            )}
            <Button type="button" size="sm" onClick={closeDialog}>
              Close
            </Button>
          </div>
        </div>
      </EditorialDialog>
    </>
  );
}
