import { BRAND } from "@finance-tracker/shared";
import { useState } from "react";
import { PaymarginLogo } from "@/components/brand/brand-mark";
import {
  TrustDialogs,
  type TrustDialogKind,
} from "@/components/security/trust-dialogs";
import { scrollIntoViewCalm } from "@/lib/motion";

const LINK_CLASS =
  "motion-crisp inline-flex min-h-11 items-center py-2 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline motion-safe:active:scale-[0.98]";

const LEGAL_LINK_CLASS =
  "motion-crisp inline-flex min-h-11 items-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline motion-safe:active:scale-[0.98]";

export interface LandingFooterProps {
  onOpenSignIn: () => void;
  onOpenCreateAccount: () => void;
}

/**
 * Three-tier editorial footer for the public landing page:
 * 1. Tagline + 3 link columns (Product, Trust, Account)
 * 2. Full-width pure HTML/CSS architectural Paymargin wordmark
 * 3. Legal bar
 */
export function LandingFooter({
  onOpenSignIn,
  onOpenCreateAccount,
}: LandingFooterProps) {
  const [activeDialog, setActiveDialog] = useState<TrustDialogKind>(null);

  return (
    <footer className="mt-8 border-t border-border pt-10 pb-24 text-foreground sm:pb-8">
      {/* Tier 1: Tagline & 3 link columns */}
      <div className="grid grid-cols-1 gap-8 md:grid-cols-12 md:gap-8">
        <div className="space-y-1 md:col-span-5">
          <p className="text-base leading-snug font-medium text-foreground">
            Know what is safe to spend.
          </p>
          <p className="text-base leading-snug text-muted-foreground">
            Plan calmly before payday.
          </p>
        </div>

        <nav
          aria-label="Footer"
          className="grid grid-cols-2 gap-x-6 gap-y-8 md:col-span-7 md:grid-cols-3 md:gap-6"
        >
          <div>
            <h2 className="text-xs font-medium text-muted-foreground">
              Product
            </h2>
            <ul className="mt-2 flex flex-col">
              <li>
                <a
                  href="#demo-preview"
                  onClick={(event) => {
                    event.preventDefault();
                    scrollIntoViewCalm(
                      document.getElementById("demo-preview"),
                      "start",
                    );
                  }}
                  className={LINK_CLASS}
                >
                  Safe-to-Spend demo
                </a>
              </li>
              <li>
                <a
                  href="#principles-heading"
                  onClick={(event) => {
                    event.preventDefault();
                    scrollIntoViewCalm(
                      document.getElementById("principles-heading"),
                      "start",
                    );
                  }}
                  className={LINK_CLASS}
                >
                  How it works
                </a>
              </li>
              <li>
                <a
                  href="#setup-preview-heading"
                  onClick={(event) => {
                    event.preventDefault();
                    scrollIntoViewCalm(
                      document.getElementById("setup-preview-heading"),
                      "start",
                    );
                  }}
                  className={LINK_CLASS}
                >
                  3-step setup
                </a>
              </li>
            </ul>
          </div>

          <div>
            <h2 className="text-xs font-medium text-muted-foreground">
              Trust
            </h2>
            <ul className="mt-2 flex flex-col">
              <li>
                <button
                  type="button"
                  onClick={() => setActiveDialog("privacy")}
                  className={LINK_CLASS}
                >
                  Privacy
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => setActiveDialog("security")}
                  className={LINK_CLASS}
                >
                  Data &amp; Security
                </button>
              </li>
            </ul>
          </div>

          <div>
            <h2 className="text-xs font-medium text-muted-foreground">
              Account
            </h2>
            <ul className="mt-2 flex flex-col">
              <li>
                <button
                  type="button"
                  onClick={onOpenSignIn}
                  className={LINK_CLASS}
                >
                  Sign in
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={onOpenCreateAccount}
                  className={LINK_CLASS}
                >
                  Create account
                </button>
              </li>
            </ul>
          </div>
        </nav>
      </div>

      {/* Tier 2: Oversized architectural brand logo */}
      <div
        aria-hidden="true"
        className="mt-10 overflow-x-clip py-2 select-none sm:mt-12 sm:py-4"
      >
        <PaymarginLogo
          variant="full"
          className="block aspect-[132/30] h-auto w-full text-foreground"
        />
      </div>

      {/* Tier 3: Bottom legal bar */}
      <div className="mt-4 flex flex-col gap-2 border-t border-border pt-4 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <p className="text-foreground">© 2027 {BRAND.name}</p>
        <p>Personal Safe-to-Spend ledger.</p>
      </div>

      <TrustDialogs
        activeDialog={activeDialog}
        onClose={() => setActiveDialog(null)}
      />
    </footer>
  );
}

export interface AppFooterProps {
  onOpenSecuritySettings?: () => void;
  isAuthenticated?: boolean;
  /** Extra mobile clearance when a fixed bottom navigation bar is present. */
  withBottomNavClearance?: boolean;
}

/**
 * Quiet utility footer for the authenticated workspace (and compact auth/onboarding
 * views). Clears the fixed mobile bottom navigation bar cleanly.
 */
export function AppFooter({
  onOpenSecuritySettings,
  isAuthenticated = false,
  withBottomNavClearance = true,
}: AppFooterProps) {
  const [activeDialog, setActiveDialog] = useState<TrustDialogKind>(null);

  return (
    <footer
      className={`mx-auto w-full border-t border-border pt-4 text-xs text-muted-foreground ${
        withBottomNavClearance
          ? "max-w-6xl px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] sm:px-6 lg:px-8 lg:pb-6"
          : "max-w-2xl pb-6"
      }`}
    >
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <p>© 2027 {BRAND.name}</p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <button
            type="button"
            onClick={() => setActiveDialog("privacy")}
            className={LEGAL_LINK_CLASS}
          >
            Privacy
          </button>
          <button
            type="button"
            onClick={() => setActiveDialog("security")}
            className={LEGAL_LINK_CLASS}
          >
            Data &amp; Security
          </button>
        </div>
      </div>

      <TrustDialogs
        activeDialog={activeDialog}
        onClose={() => setActiveDialog(null)}
        isAuthenticated={isAuthenticated}
        onOpenSecuritySettings={onOpenSecuritySettings}
      />
    </footer>
  );
}
