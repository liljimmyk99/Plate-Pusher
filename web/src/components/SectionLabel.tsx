import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/**
 * The small muted label over a section, list or group, in sentence case: an eyebrow, a group
 * heading ("Isolated", "Up next"). Pick the element with `as` (a heading when it names what
 * follows); change the colour with `className`.
 *
 * @param props - The element to use as `as`, and any HTML props.
 * @returns The label.
 */
export function SectionLabel({
  as: Tag = "span",
  className,
  ...props
}: HTMLAttributes<HTMLElement> & { as?: "span" | "p" | "div" | "h2" | "h3" }) {
  return <Tag className={cn("text-xs font-medium text-muted-foreground", className)} {...props} />;
}
