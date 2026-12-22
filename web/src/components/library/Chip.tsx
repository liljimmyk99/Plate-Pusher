import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/**
 * A rounded chip button (filters, muscle groups, variations). As a toggle it carries
 * `aria-pressed`; inside a `role="radiogroup"` pass `role="radio"` and `aria-checked` instead. At
 * least 44px tall, our touch target.
 *
 * @param props - Whether it is selected, and any button props.
 * @returns The chip.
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
        "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-meta font-semibold whitespace-nowrap transition-colors",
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

/**
 * A row of chips. Too many scroll sideways on a phone and wrap from 768px, where a mouse can't
 * swipe.
 *
 * @param props - Any `<div>` props, with the chips as `children`.
 * @returns The row.
 */
export function ChipRow({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("-mx-1 flex shrink-0 gap-2 overflow-x-auto px-1 pb-1 md:flex-wrap", className)} {...props} />;
}
