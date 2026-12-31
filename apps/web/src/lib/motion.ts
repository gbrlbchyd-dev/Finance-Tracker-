import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

/** Matches `--duration-exit` in `apps/web/src/styles/globals.css`. */
export const MOTION_EXIT_MS = 140;

/** Matches `--duration-toast-out` in `apps/web/src/styles/globals.css`. */
export const MOTION_TOAST_EXIT_MS = 150;

/** Matches row delete exit fade in `apps/web/src/styles/globals.css`. */
export const MOTION_ROW_EXIT_MS = 150;

/** Brief tap-tint window before opening the mobile transaction edit panel. */
export const MOTION_TAP_DELAY_MS = 90;

/** Hold duration for transient copy/export/save checkmark confirmations. */
export const MOTION_CONFIRM_HOLD_MS = 1500;

interface ViewTransitionLike {
  finished: Promise<void>;
}

interface ViewTransitionDocument {
  startViewTransition?: (update: () => void) => ViewTransitionLike;
}

/**
 * Returns `true` when the user has requested reduced motion via OS/browser settings.
 */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Collapses JS-scheduled animation delays to `0ms` when reduced motion is active.
 */
export function getEffectiveMotionDelay(durationMs: number): number {
  return durationMs <= 0 || prefersReducedMotion() ? 0 : durationMs;
}

/**
 * Smoothly scrolls an element into view only when motion is allowed; falls back
 * to instant scrolling (`behavior: "auto"`) under `prefers-reduced-motion: reduce`.
 */
export function scrollIntoViewCalm(
  element: Element | null | undefined,
  block: ScrollLogicalPosition = "start",
): void {
  if (!element || typeof element.scrollIntoView !== "function") {
    return;
  }
  element.scrollIntoView({
    behavior: prefersReducedMotion() ? "auto" : "smooth",
    block,
  });
}

export interface TransientConfirmState<T extends string = string> {
  activeKey: T | null;
  trigger: (key: T) => void;
  clear: () => void;
}

/**
 * Lifecycle-safe transient confirmation state (e.g., swapping a Copy/Download/Save
 * icon to a Check icon for ~1.5s). Clears pending timers on re-trigger and unmount.
 */
export function useTransientConfirm<T extends string = string>(
  holdMs: number = MOTION_CONFIRM_HOLD_MS,
): TransientConfirmState<T> {
  const [activeKey, setActiveKey] = useState<T | null>(null);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback((): void => {
    if (timerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const clear = useCallback((): void => {
    clearTimer();
    setActiveKey(null);
  }, [clearTimer]);

  const trigger = useCallback(
    (key: T): void => {
      clearTimer();
      setActiveKey(key);
      if (typeof window === "undefined") {
        return;
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setActiveKey(null);
      }, holdMs);
    },
    [clearTimer, holdMs],
  );

  useEffect(() => clearTimer, [clearTimer]);

  return { activeKey, trigger, clear };
}

export interface ExitTimerController {
  schedule: (delayMs: number, callback: () => void) => void;
  cancel: () => void;
}

/**
 * Cancellation-safe single-shot timer for row exit fades and mobile tap flashes.
 * Runs synchronously when `prefers-reduced-motion: reduce` is active.
 */
export function useExitTimer(): ExitTimerController {
  const timerRef = useRef<number | null>(null);

  const cancel = useCallback((): void => {
    if (timerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const schedule = useCallback(
    (delayMs: number, callback: () => void): void => {
      cancel();
      const effectiveMs = getEffectiveMotionDelay(delayMs);
      if (effectiveMs <= 0 || typeof window === "undefined") {
        callback();
        return;
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        callback();
      }, effectiveMs);
    },
    [cancel],
  );

  useEffect(() => cancel, [cancel]);

  return { schedule, cancel };
}

export interface AnimatedPresenceState {
  /** Keep the DOM mounted while open or while the exit animation finishes. */
  mounted: boolean;
  /** Feed to `data-state` for matching CSS enter/exit keyframes. */
  dataState: "open" | "closed";
  /** Unmount immediately without waiting for the exit timer (e.g., on route transitions). */
  dismissImmediately: () => void;
}

/**
 * Lightweight zero-dependency presence hook for overlays, sheets, popovers, and toasts.
 * Keeps elements mounted for `exitDurationMs` when `open` transitions from `true` to
 * `false` so compositor exit keyframes can run cleanly, while immediately unmounting
 * when `prefers-reduced-motion: reduce` is active.
 */
export function useAnimatedPresence(
  open: boolean,
  exitDurationMs: number = MOTION_EXIT_MS,
): AnimatedPresenceState {
  const [internalMounted, setInternalMounted] = useState(open);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback((): void => {
    if (timerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const dismissImmediately = useCallback((): void => {
    clearTimer();
    setInternalMounted(false);
  }, [clearTimer]);

  useEffect(() => {
    clearTimer();

    if (open) {
      setInternalMounted(true);
      return;
    }

    if (!internalMounted) {
      return;
    }

    if (exitDurationMs <= 0 || prefersReducedMotion() || typeof window === "undefined") {
      setInternalMounted(false);
      return;
    }

    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setInternalMounted(false);
    }, exitDurationMs);

    return clearTimer;
  }, [open, exitDurationMs, internalMounted, clearTimer]);

  useEffect(() => clearTimer, [clearTimer]);

  return {
    mounted: open || internalMounted,
    dataState: open ? "open" : "closed",
    dismissImmediately,
  };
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

  const doc = document as unknown as ViewTransitionDocument;

  if (prefersReducedMotion() || typeof doc.startViewTransition !== "function") {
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
