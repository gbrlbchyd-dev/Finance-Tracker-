import type { Account, Category } from "@finance-tracker/shared";
import { X } from "lucide-react";
import { useEffect, useRef, type RefObject } from "react";
import {
  TransactionEntryForm,
  type EntryMode,
} from "@/components/ledger/transaction-entry-form";
import { Button } from "@/components/ui/button";
import { ICON_STROKE_WIDTH } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { MOTION_EXIT_MS, useAnimatedPresence } from "@/lib/motion";

export interface QuickAddSheetProps {
  open: boolean;
  defaultCurrency: string;
  accounts: Account[];
  categories: Category[];
  initialAccountId?: string;
  returnFocusRef?: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onSaved: (mode: EntryMode) => Promise<void> | void;
  onGoToAccounts: () => void;
}

/**
 * Global quick-add entry sheet rendered directly over the current route so
 * tapping the mobile bottom navigation's center `+ Add` button never changes
 * URL, active tab highlight, or background scroll position.
 */
export function QuickAddSheet({
  open,
  defaultCurrency,
  accounts,
  categories,
  initialAccountId,
  returnFocusRef,
  onClose,
  onSaved,
  onGoToAccounts,
}: QuickAddSheetProps) {
  const navigatingAwayRef = useRef(false);
  const { mounted, dataState } = useAnimatedPresence(open, MOTION_EXIT_MS);

  useEffect(() => {
    if (!open) return;
    navigatingAwayRef.current = false;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      if (!navigatingAwayRef.current) {
        requestAnimationFrame(() => returnFocusRef?.current?.focus());
      }
    };
  }, [open, onClose, returnFocusRef]);

  if (!mounted) {
    return null;
  }

  return (
    <div
      className={cn(
        "fixed inset-0 z-50 flex flex-col justify-end md:items-center md:justify-center md:p-4",
        dataState === "closed" && "pointer-events-none",
      )}
      role="dialog"
      aria-modal="true"
      aria-label="Add transaction"
    >
      <div
        aria-hidden="true"
        data-state={dataState}
        onClick={onClose}
        className="motion-backdrop fixed inset-0 bg-black/48"
      />

      <div
        data-state={dataState}
        className="motion-sheet relative z-10 flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-xl border-t border-border bg-surface text-foreground shadow-lg md:max-w-lg md:rounded-lg md:border"
      >
        <div
          aria-hidden="true"
          className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-border md:hidden"
        />

        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-3">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            Add entry
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close add entry"
            className="motion-crisp inline-flex min-h-11 min-w-11 shrink-0 touch-manipulation items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
          </button>
        </div>

        <div className="overflow-y-auto overscroll-contain px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] md:pb-5">
          {accounts.length === 0 ? (
            <div className="space-y-4 py-4">
              <p className="text-sm text-muted-foreground">
                Add a wallet or bank account before recording an entry.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={onClose}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    navigatingAwayRef.current = true;
                    onClose();
                    onGoToAccounts();
                  }}
                >
                  Go to Accounts
                </Button>
              </div>
            </div>
          ) : (
            <TransactionEntryForm
              variant="quick-add"
              defaultCurrency={defaultCurrency}
              accounts={accounts}
              categories={categories}
              initialAccountId={initialAccountId}
              autoFocusAmountDesktop
              onSaved={onSaved}
              onCancel={onClose}
            />
          )}
        </div>
      </div>
    </div>
  );
}
