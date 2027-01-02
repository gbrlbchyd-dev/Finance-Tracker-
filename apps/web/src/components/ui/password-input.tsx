import { Eye, EyeOff } from "lucide-react";
import { useState, type ComponentProps } from "react";
import { ICON_STROKE_WIDTH } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";

export interface PasswordInputProps
  extends Omit<ComponentProps<"input">, "type"> {
  id: string;
  showLabel?: string;
  hideLabel?: string;
  /** Optional controlled visibility (defaults to internal state). */
  visible?: boolean;
  onVisibleChange?: (visible: boolean) => void;
}

/**
 * Accessible password input with a 44x44px Show/Hide toggle wired via
 * `aria-controls` and `aria-pressed`.
 */
export function PasswordInput({
  id,
  showLabel = "Show password",
  hideLabel = "Hide password",
  visible: controlledVisible,
  onVisibleChange,
  className,
  ...props
}: PasswordInputProps) {
  const [internalVisible, setInternalVisible] = useState(false);
  const isVisible = controlledVisible ?? internalVisible;

  const handleToggle = (): void => {
    const next = !isVisible;
    if (controlledVisible === undefined) {
      setInternalVisible(next);
    }
    onVisibleChange?.(next);
  };

  return (
    <div className="relative flex items-center">
      <Input
        id={id}
        type={isVisible ? "text" : "password"}
        className={cn("pr-12", className)}
        {...props}
      />
      <button
        type="button"
        aria-label={isVisible ? hideLabel : showLabel}
        aria-controls={id}
        aria-pressed={isVisible}
        onClick={handleToggle}
        className="motion-crisp absolute right-0 inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted-foreground hover:text-foreground motion-safe:active:scale-[0.98]"
      >
        {isVisible ? (
          <EyeOff
            className="h-4 w-4"
            strokeWidth={ICON_STROKE_WIDTH}
            aria-hidden="true"
          />
        ) : (
          <Eye
            className="h-4 w-4"
            strokeWidth={ICON_STROKE_WIDTH}
            aria-hidden="true"
          />
        )}
      </button>
    </div>
  );
}
