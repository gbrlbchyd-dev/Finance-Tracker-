import type { Account, Category } from "@finance-tracker/shared";
import { X } from "lucide-react";
import { useEffect, useId, useRef, type MouseEvent, type RefObject } from "react";
import {
  TransactionEntryForm,
  type EntryMode,
} from "@/components/ledger/transaction-entry-form";
import { Button } from "@/components/ui/button";
import { ICON_STROKE_WIDTH } from "@/components/ui/icons";
import { MOTION_EXIT_MS, useAnimatedPresence } from "@/lib/motion";

export interface QuickAddSheetProps {
  open: boolean;
  defaultCurrency: string;
  accounts: Account[];
  categories: Category[];
  initialAccountId?: string;
  returnFocusRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
  onSaved: (mode: EntryMode) => Promise<void> | void;
  onGoToAccounts: () => void;
}

/**
 * Global quick-add entry sheet rendered directly over the current route using a
 * native modal `<dialog>` for true focus trapping, top-layer stacking, Escape
 * handling, and screen-reader inertness without changing URL or scroll position.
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
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const navigatingAwayRef = useRef(false);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const { mounted } = useAnimatedPresence(open, MOTION_EXIT_MS);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      navigatingAwayRef.current = false;
      const explicitTrigger = returnFocusRef?.current;
      prevFocusRef.current =
        explicitTrigger && explicitTrigger.getClientRects().length > 0
          ? explicitTrigger
          : document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
      if (!dialog.open) {
        dialog.showModal();
      }
      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = previousOverflow;
      };
    }

    if (dialog.open) {
      dialog.close();
      if (!navigatingAwayRef.current) {
        const target = prevFocusRef.current;
        if (target && target.isConnected) {
          requestAnimationFrame(() => target.focus());
        }
      }
    }
  }, [open, returnFocusRef]);

  const handleBackdropClick = (event: MouseEvent<HTMLDialogElement>): void => {
    if (event.target === dialogRef.current) {
      onClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(event) => {
        if (event.target !== dialogRef.current) return;
        event.preventDefault();
        onClose();
      }}
      onClose={(event) => {
        if (event.target !== dialogRef.current) return;
        if (open) {
          onClose();
        }
      }}
      onClick={handleBackdropClick}
      className="editorial-dialog m-0 mt-auto w-full max-w-none rounded-t-xl border-t border-border bg-surface p-0 text-foreground shadow-lg md:m-auto md:max-w-lg md:rounded-lg md:border"
      {...({ closedby: "any" } as Record<string, string>)}
    >
      {mounted && (
        <div className="flex max-h-[85dvh] flex-col overflow-hidden">
          <div
            aria-hidden="true"
            className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-border md:hidden"
          />

          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-3">
            <h2
              id={titleId}
              className="text-base font-semibold tracking-tight text-foreground"
            >
              Add entry
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close add entry"
              className="motion-crisp inline-flex min-h-11 min-w-11 shrink-0 touch-manipulation items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground motion-safe:active:scale-[0.98]"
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
      )}
    </dialog>
  );
}
