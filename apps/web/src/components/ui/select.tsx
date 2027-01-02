import { Check, ChevronDown, Search, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { ICON_STROKE_WIDTH } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { MOTION_EXIT_MS, useAnimatedPresence } from "@/lib/motion";

export interface SelectOption {
  value: string;
  label: string;
  /** Optional secondary labels separated via flex gap (no literal interpuncts). */
  meta?: ReadonlyArray<string>;
  /** Optional short muted indicator (e.g. "Excluded"). */
  note?: string;
  /** Extra search terms matched when options.length >= 7. */
  keywords?: string;
  disabled?: boolean;
}

export interface SelectProps {
  id: string;
  /** ID of the visible `<label>` element associated with this control. */
  labelId?: string;
  /** Heading displayed at the top of the mobile bottom sheet. */
  sheetTitle: string;
  value: string;
  options: ReadonlyArray<SelectOption>;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** Optional decorative icon rendered before the selected label. */
  leadingIcon?: ReactNode;
  onChange: (value: string) => void;
}

interface PopoverCoords {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
  placement: "bottom" | "top";
}

function supportsPopoverApi(
  el: HTMLDivElement,
): el is HTMLDivElement & { showPopover: () => void; hidePopover: () => void } {
  return (
    typeof (el as { showPopover?: unknown }).showPopover === "function" &&
    typeof (el as { hidePopover?: unknown }).hidePopover === "function"
  );
}

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 767px)").matches
      : false,
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(max-width: 767px)");
    const listener = (event: MediaQueryListEvent): void => {
      setIsMobile(event.matches);
    };
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);

  return isMobile;
}

function findNextEnabledIndex(
  items: ReadonlyArray<SelectOption>,
  startIndex: number,
  direction: 1 | -1,
): number {
  const count = items.length;
  if (count === 0) return -1;
  for (let step = 1; step <= count; step += 1) {
    const idx = (startIndex + direction * step + count) % count;
    if (!items[idx]?.disabled) {
      return idx;
    }
  }
  return -1;
}

function computePopoverCoords(trigger: HTMLButtonElement): PopoverCoords | null {
  const rect = trigger.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (rect.bottom < 0 || rect.top > vh) {
    return null;
  }
  const gap = 6;
  const margin = 16;
  const maxWidth = Math.min(352, Math.max(200, vw - margin * 2));
  const width = Math.min(Math.max(rect.width, 224), maxWidth);
  const left = Math.max(margin, Math.min(rect.left, vw - width - margin));
  const spaceBelow = vh - rect.bottom - gap - 12;
  const spaceAbove = rect.top - gap - 12;
  const placement: "bottom" | "top" =
    spaceBelow < 240 && spaceAbove > spaceBelow ? "top" : "bottom";

  if (placement === "top") {
    return {
      left,
      width,
      bottom: vh - rect.top + gap,
      maxHeight: Math.max(140, Math.min(320, spaceAbove)),
      placement,
    };
  }
  return {
    left,
    width,
    top: rect.bottom + gap,
    maxHeight: Math.max(140, Math.min(320, spaceBelow)),
    placement,
  };
}

/**
 * Dependency-free accessible Select primitive styled in Paymargin's warm-paper /
 * matte-charcoal palette. Uses `popover="manual"` with viewport-clamped auto-flip
 * positioning on desktop (`>= md`) so it escapes overflow/dialog ancestors, and a
 * native top-layer `<dialog>` bottom sheet on mobile (`< md`) so it stacks cleanly
 * above parent modals. Shows a search input only when `options.length >= 7`.
 */
export function Select({
  id,
  labelId,
  sheetTitle,
  value,
  options,
  placeholder = "Select…",
  disabled = false,
  className,
  leadingIcon,
  onChange,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [popoverCoords, setPopoverCoords] = useState<PopoverCoords | null>(null);
  const [usingFallbackPopover, setUsingFallbackPopover] = useState(false);

  const isMobile = useIsMobileViewport();
  const desktopOpen = open && !isMobile;
  const mobileOpen = open && isMobile;
  const mobilePresence = useAnimatedPresence(mobileOpen, MOTION_EXIT_MS);
  const desktopPresence = useAnimatedPresence(desktopOpen, MOTION_EXIT_MS);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const mobileDialogRef = useRef<HTMLDialogElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();
  const titleId = useId();

  const showSearch = options.length >= 7;
  const selectedOption = options.find((opt) => opt.value === value);

  const filteredOptions = useMemo(() => {
    if (!showSearch) return options;
    const normalized = query.trim().toLowerCase();
    if (!normalized) return options;
    return options.filter((opt) => {
      const haystack = [
        opt.label,
        ...(opt.meta ?? []),
        opt.note ?? "",
        opt.keywords ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(normalized);
    });
  }, [options, query, showSearch]);

  const closeMenu = useCallback((restoreFocus: boolean): void => {
    setOpen(false);
    setQuery("");
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }, []);

  const openMenu = (): void => {
    if (disabled) return;
    const selectedIdx = options.findIndex(
      (opt) => opt.value === value && !opt.disabled,
    );
    const firstEnabledIdx = options.findIndex((opt) => !opt.disabled);
    setQuery("");
    setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : Math.max(0, firstEnabledIdx));
    if (!isMobile && triggerRef.current) {
      setPopoverCoords(computePopoverCoords(triggerRef.current));
    }
    setOpen(true);
  };

  const selectOption = (option: SelectOption | undefined): void => {
    if (!option || option.disabled) return;
    onChange(option.value);
    closeMenu(true);
  };

  // Keep highlighted option valid when search filters shrink the list
  useEffect(() => {
    if (!open) return;
    if (filteredOptions.length === 0) {
      setHighlightedIndex(-1);
      return;
    }
    const current = filteredOptions[highlightedIndex];
    if (!current || current.disabled) {
      const next = filteredOptions.findIndex((opt) => !opt.disabled);
      setHighlightedIndex(next);
    }
  }, [filteredOptions, highlightedIndex, open]);

  // Synchronize desktop popover top-layer state and coordinates
  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!el) {
      setUsingFallbackPopover(false);
      return;
    }

    if (desktopOpen) {
      if (triggerRef.current) {
        setPopoverCoords(computePopoverCoords(triggerRef.current));
      }
      if (supportsPopoverApi(el)) {
        setUsingFallbackPopover(false);
        try {
          if (!el.matches(":popover-open")) {
            el.showPopover();
          }
        } catch {
          setUsingFallbackPopover(true);
        }
      } else {
        setUsingFallbackPopover(true);
      }
    } else if (supportsPopoverApi(el)) {
      try {
        if (el.matches(":popover-open")) {
          el.hidePopover();
        }
      } catch {
        // Ignore if already detached from top layer.
      }
    }
  }, [desktopOpen, desktopPresence.mounted]);

  // Keep desktop popover aligned on scroll/resize and close if trigger leaves view
  useEffect(() => {
    if (!desktopOpen) return;
    const handleReposition = (event: Event): void => {
      if (
        event.type === "scroll" &&
        popoverRef.current &&
        event.target instanceof Node &&
        popoverRef.current.contains(event.target)
      ) {
        return;
      }
      if (!triggerRef.current) return;
      const next = computePopoverCoords(triggerRef.current);
      if (!next) {
        closeMenu(false);
        return;
      }
      setPopoverCoords(next);
    };
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [desktopOpen, closeMenu]);

  // Synchronize mobile native <dialog> top-layer state
  useEffect(() => {
    const dialog = mobileDialogRef.current;
    if (!dialog) return;
    if (mobileOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [mobileOpen]);

  // Focus listbox or desktop search input when opening (avoid forcing mobile keyboard)
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      if (showSearch && !isMobile) {
        searchInputRef.current?.focus();
      } else {
        listboxRef.current?.focus();
      }
      const activeEl = document.getElementById(
        `${listboxId}-opt-${highlightedIndex}`,
      );
      activeEl?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
    // Only run focus transfer when menu transitions open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isMobile, showSearch]);

  // Close on outside click on desktop
  useEffect(() => {
    if (!desktopOpen) return;
    const handlePointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target && containerRef.current && !containerRef.current.contains(target)) {
        closeMenu(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [desktopOpen, closeMenu]);

  // Lock background scroll while mobile bottom sheet is open
  useEffect(() => {
    if (!mobileOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileOpen]);

  // Scroll highlighted item into view on keyboard navigation
  useEffect(() => {
    if (!open || highlightedIndex < 0) return;
    const activeEl = document.getElementById(`${listboxId}-opt-${highlightedIndex}`);
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [open, highlightedIndex, listboxId]);

  const handleListKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    switch (event.key) {
      case "ArrowDown": {
        event.preventDefault();
        const next = findNextEnabledIndex(filteredOptions, highlightedIndex, 1);
        if (next >= 0) setHighlightedIndex(next);
        break;
      }
      case "ArrowUp": {
        event.preventDefault();
        const prev = findNextEnabledIndex(filteredOptions, highlightedIndex, -1);
        if (prev >= 0) setHighlightedIndex(prev);
        break;
      }
      case "Home": {
        event.preventDefault();
        const first = filteredOptions.findIndex((opt) => !opt.disabled);
        if (first >= 0) setHighlightedIndex(first);
        break;
      }
      case "End": {
        event.preventDefault();
        let last = -1;
        for (let i = filteredOptions.length - 1; i >= 0; i -= 1) {
          if (!filteredOptions[i]?.disabled) {
            last = i;
            break;
          }
        }
        if (last >= 0) setHighlightedIndex(last);
        break;
      }
      case "Enter": {
        event.preventDefault();
        selectOption(filteredOptions[highlightedIndex]);
        break;
      }
      case " ": {
        if (event.target === searchInputRef.current) return;
        event.preventDefault();
        selectOption(filteredOptions[highlightedIndex]);
        break;
      }
      case "Escape": {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
        break;
      }
      default:
        break;
    }
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!open) {
        openMenu();
      }
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    }
  };

  const handleMobileBackdropClick = (event: MouseEvent<HTMLDialogElement>): void => {
    event.stopPropagation();
    if (event.target === mobileDialogRef.current) {
      closeMenu(true);
    }
  };

  const activeDescendantId =
    open && highlightedIndex >= 0 && filteredOptions[highlightedIndex]
      ? `${listboxId}-opt-${highlightedIndex}`
      : undefined;

  const popoverStyle: CSSProperties | undefined = popoverCoords
    ? {
        left: `${popoverCoords.left}px`,
        width: `${popoverCoords.width}px`,
        ...(popoverCoords.placement === "top"
          ? { bottom: `${popoverCoords.bottom ?? 0}px` }
          : { top: `${popoverCoords.top ?? 0}px` }),
        transformOrigin:
          popoverCoords.placement === "top" ? "bottom left" : "top left",
      }
    : undefined;

  const listContent = (
    <>
      {showSearch && (
        <div className="border-b border-border p-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              strokeWidth={ICON_STROKE_WIDTH}
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleListKeyDown}
              placeholder="Search…"
              aria-label={`Search ${sheetTitle}`}
              className="min-h-11 w-full rounded-md border border-border-control bg-background pr-3 pl-9 font-sans text-base text-foreground placeholder:text-muted-foreground/70 md:text-sm"
            />
          </div>
        </div>
      )}

      <div
        ref={listboxRef}
        id={listboxId}
        role="listbox"
        tabIndex={-1}
        aria-label={sheetTitle}
        aria-activedescendant={activeDescendantId}
        onKeyDown={handleListKeyDown}
        style={
          !isMobile && popoverCoords
            ? { maxHeight: `${Math.max(120, popoverCoords.maxHeight - (showSearch ? 62 : 0))}px` }
            : undefined
        }
        className={cn(
          "overflow-y-auto overscroll-contain p-1.5 focus:outline-none",
          isMobile ? "max-h-[calc(60dvh-4.5rem)]" : "max-h-72",
        )}
      >
        {filteredOptions.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">
            No matching options.
          </p>
        ) : (
          filteredOptions.map((option, index) => {
            const isSelected = option.value === value;
            const isHighlighted = index === highlightedIndex;
            return (
              <div
                key={option.value}
                id={`${listboxId}-opt-${index}`}
                role="option"
                aria-selected={isSelected}
                aria-disabled={option.disabled || undefined}
                data-highlighted={isHighlighted ? "true" : undefined}
                onMouseEnter={() => {
                  if (!option.disabled) setHighlightedIndex(index);
                }}
                onClick={() => selectOption(option)}
                className={cn(
                  "motion-crisp flex min-h-11 w-full cursor-pointer touch-manipulation items-center justify-between gap-3 rounded-md px-3 py-2 font-sans text-sm",
                  isSelected
                    ? "bg-primary-wash font-medium text-foreground"
                    : isHighlighted
                      ? "bg-muted text-foreground"
                      : "text-foreground",
                  option.disabled && "cursor-not-allowed opacity-50",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{option.label}</span>
                  {(option.meta?.length || option.note) && (
                    <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-xs font-normal text-muted-foreground">
                      {option.meta?.map((item) => (
                        <span key={item} className={/^[A-Z]{3}$/.test(item) ? "tabular-mono" : undefined}>
                          {item}
                        </span>
                      ))}
                      {option.note && (
                        <span className="text-warning">{option.note}</span>
                      )}
                    </span>
                  )}
                </span>

                <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
                  {isSelected && (
                    <Check
                      className="h-4 w-4 text-primary-text"
                      strokeWidth={2.25}
                      aria-hidden="true"
                    />
                  )}
                </span>
              </div>
            );
          })
        )}
      </div>
    </>
  );

  return (
    <div ref={containerRef} className={cn("relative", className)}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-labelledby={labelId ? `${labelId} ${id}` : undefined}
        onClick={() => (open ? closeMenu(true) : openMenu())}
        onKeyDown={handleTriggerKeyDown}
        className={cn(
          "motion-crisp menu-hover-surface flex min-h-11 w-full touch-manipulation items-center justify-between gap-2 rounded-md border border-border-control bg-surface px-3 py-2 text-left font-sans text-sm font-medium text-foreground motion-safe:active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60",
          open && "border-primary",
        )}
      >
        <span
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 truncate",
            !selectedOption && "text-muted-foreground/70",
          )}
        >
          {leadingIcon && (
            <span className="inline-flex shrink-0 items-center text-muted-foreground" aria-hidden="true">
              {leadingIcon}
            </span>
          )}
          <span className="min-w-0 truncate">
            {selectedOption?.label ?? placeholder}
          </span>
        </span>
        <ChevronDown
          className={cn(
            "motion-chevron h-4 w-4 shrink-0 text-muted-foreground",
            open && "rotate-180",
          )}
          strokeWidth={ICON_STROKE_WIDTH}
          aria-hidden="true"
        />
      </button>

      {desktopPresence.mounted && (
        <div
          ref={popoverRef}
          popover="manual"
          data-placement={popoverCoords?.placement ?? "bottom"}
          data-fallback-open={usingFallbackPopover && desktopOpen ? "true" : undefined}
          style={popoverStyle}
          className={cn(
            "select-popover z-50 overflow-hidden rounded-lg shadow-md",
            !desktopOpen && "pointer-events-none",
          )}
        >
          {listContent}
        </div>
      )}

      <dialog
        ref={mobileDialogRef}
        aria-labelledby={titleId}
        onCancel={(event) => {
          event.preventDefault();
          event.stopPropagation();
          closeMenu(true);
        }}
        onClose={(event) => {
          event.stopPropagation();
          if (event.target === mobileDialogRef.current && mobileOpen) {
            closeMenu(true);
          }
        }}
        onClick={handleMobileBackdropClick}
        className="select-sheet-dialog m-0 mt-auto w-full max-w-none rounded-t-xl border-t border-border bg-surface p-0 text-foreground shadow-lg"
        {...({ closedby: "any" } as Record<string, string>)}
      >
        {mobilePresence.mounted && (
          <div className="flex max-h-[60dvh] flex-col pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]">
            <div
              aria-hidden="true"
              className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-border"
            />
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-2">
              <h2 id={titleId} className="font-sans text-sm font-semibold text-foreground">
                {sheetTitle}
              </h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => closeMenu(true)}
                className="motion-crisp inline-flex min-h-11 min-w-11 touch-manipulation items-center justify-center rounded-md text-muted-foreground hover:text-foreground motion-safe:active:scale-[0.98]"
              >
                <X className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
              </button>
            </div>
            {listContent}
          </div>
        )}
      </dialog>
    </div>
  );
}
