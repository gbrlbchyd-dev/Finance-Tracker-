import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type InlineNoticeTone = "error" | "info" | "warning";
export type InlineNoticeSize = "default" | "compact";

export interface InlineNoticeProps {
  id?: string;
  tone: InlineNoticeTone;
  size?: InlineNoticeSize;
  role?: "alert" | "status";
  reveal?: boolean;
  className?: string;
  children: ReactNode;
}

const TONE_CLASSES: Record<InlineNoticeTone, string> = {
  error: "border-destructive text-destructive",
  info: "border-primary text-foreground",
  warning: "border-warning text-foreground",
};

const SIZE_CLASSES: Record<InlineNoticeSize, string> = {
  default: "text-sm",
  compact: "text-xs",
};

/**
 * Shared editorial left-ruled status and validation notice used across forms,
 * nested row editors, and workspace views.
 */
export function InlineNotice({
  id,
  tone,
  size = "default",
  role,
  reveal = false,
  className,
  children,
}: InlineNoticeProps) {
  const resolvedRole = role ?? (tone === "error" ? "alert" : "status");
  return (
    <div
      id={id}
      role={resolvedRole}
      className={cn(
        "border-l-2 pl-3",
        TONE_CLASSES[tone],
        SIZE_CLASSES[size],
        reveal && "reveal-discrete",
        className,
      )}
    >
      {children}
    </div>
  );
}
