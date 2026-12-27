import { flushSync } from "react-dom";

interface ViewTransitionLike {
  finished: Promise<void>;
}

interface ViewTransitionDocument {
  startViewTransition?: (update: () => void) => ViewTransitionLike;
}

function focusElementById(focusTargetId: string | undefined): void {
  if (!focusTargetId || typeof document === "undefined") {
    return;
  }
  const target = document.getElementById(focusTargetId);
  if (target instanceof HTMLElement) {
    target.focus({ preventScroll: false });
  }
}

/**
 * Runs a same-document view transition when supported and motion is allowed.
 * Uses flushSync so the browser snapshots the updated React DOM immediately,
 * then routes keyboard focus to the incoming heading after transition finish.
 */
export function runViewTransition(
  update: () => void,
  focusTargetId?: string,
): void {
  if (typeof document === "undefined") {
    update();
    return;
  }

  const prefersReduced =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const doc = document as unknown as ViewTransitionDocument;

  if (prefersReduced || typeof doc.startViewTransition !== "function") {
    update();
    if (focusTargetId && typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => focusElementById(focusTargetId));
    }
    return;
  }

  try {
    const transition = doc.startViewTransition(() => {
      flushSync(update);
    });
    if (focusTargetId) {
      transition.finished
        .catch(() => undefined)
        .finally(() => focusElementById(focusTargetId));
    }
  } catch {
    update();
    if (focusTargetId && typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => focusElementById(focusTargetId));
    }
  }
}
