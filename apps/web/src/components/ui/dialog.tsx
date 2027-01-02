import { X } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  type MouseEvent,
  type ReactNode,
} from "react";
import { ICON_STROKE_WIDTH } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { MOTION_EXIT_MS, useAnimatedPresence } from "@/lib/motion";

export interface EditorialDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
}

/**
 * Accessible native `<dialog>` rendered as a bottom-anchored sheet on mobile
 * and a centered editorial modal on desktop. Uses `showModal()` for native
 * focus trapping, top-layer stacking, Escape handling, and screen-reader
 * inertness, with a click-outside light-dismiss fallback.
 */
export function EditorialDialog({
  open,
  onClose,
  title,
  description,
  children,
  className,
}: EditorialDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const { mounted } = useAnimatedPresence(open, MOTION_EXIT_MS);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleBackdropClick = (event: MouseEvent<HTMLDialogElement>): void => {
    // Light-dismiss fallback when clicking directly on the `<dialog>` backdrop
    if (event.target === dialogRef.current) {
      onClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onClose={onClose}
      onClick={handleBackdropClick}
      className={cn(
        "editorial-dialog safe-bottom-bar m-0 mt-auto w-full max-w-none rounded-t-xl border border-border bg-surface p-0 text-foreground shadow-lg sm:m-auto sm:max-w-lg sm:rounded-lg",
        className,
      )}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      {mounted && (
        <div className="max-h-[88dvh] overflow-y-auto p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3 border-b border-border pb-4">
            <div className="min-w-0 space-y-1">
              <h2
                id={titleId}
                className="text-lg font-semibold tracking-tight text-foreground"
              >
                {title}
              </h2>
              {description && (
                <p
                  id={descriptionId}
                  className="text-xs leading-relaxed text-muted-foreground"
                >
                  {description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={`Close ${title}`}
              className="motion-crisp inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground motion-safe:active:scale-[0.98]"
            >
              <X
                className="h-4 w-4"
                strokeWidth={ICON_STROKE_WIDTH}
                aria-hidden="true"
              />
            </button>
          </div>

          <div className="pt-4">{children}</div>
        </div>
      )}
    </dialog>
  );
}
