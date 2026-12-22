import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The "F" switch next to a count: the set runs until no more reps (or seconds) are possible.
 *
 * @param props - Whether it is on, what it applies to, and `onChange`.
 * @returns The toggle button.
 */
export function FailureToggle({
  pressed,
  onChange,
  label,
  disabled,
  className,
}: {
  pressed: boolean;
  onChange: (pressed: boolean) => void;
  /** What it applies to, such as "set 1". */
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Button
      type="button"
      variant={pressed ? "default" : "outline"}
      aria-pressed={pressed}
      aria-label={`To failure, ${label}`}
      title="To failure"
      disabled={disabled}
      onClick={() => onChange(!pressed)}
      className={cn("h-12 w-11 shrink-0 text-base font-semibold", className)}
    >
      F
    </Button>
  );
}
