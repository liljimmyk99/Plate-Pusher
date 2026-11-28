import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/**
 * A rounded chip button (filters, muscle groups, variations). As a toggle it
 * carries `aria-pressed`; inside a `role="radiogroup"` pass `role="radio"`
 * and `aria-checked` instead. 40px tall with a 44px hit area from padding.
 */
export function Chip({
  selected = false,
  className,
  ...props
}: ComponentProps<"button"> & { selected?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold whitespace-nowrap transition-colors",
        "focus-visible:ring-[3px] focus-visible:ring-ring/35 focus-visible:outline-none disabled:opacity-50",
        selected
          ? "border-primary bg-primary/10 text-foreground"
          : "border-input bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
        className,
      )}
      {...props}
    />
  );
}

/** A horizontally scrolling row of chips (web/AGENTS.md: chip rows that can overflow scroll sideways). */
export function ChipRow({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("-mx-1 flex gap-2 overflow-x-auto px-1 pb-1", className)} {...props} />;
}
