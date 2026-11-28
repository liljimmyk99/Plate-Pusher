import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

/*
 * App-wide rules (web/AGENTS.md, Forge):
 * - Badges are pills (rounded-full), 12px/600 with tabular numerals.
 * - Our domain variants live here so every screen draws them the same way:
 *   `default` is the accent (New PR, Suggested), `drop` soft orange (drop
 *   sets), `superset` blue, `planned` a dashed outline (planned or empty),
 *   `archived` muted, and `info` blue (e.g. "Admins only"). Colours come from
 *   tokens only.
 * - `destructive` uses the danger-alert tokens, like inline errors.
 */
const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap tabular-nums transition-[color,box-shadow] focus-visible:ring-[3px] focus-visible:ring-ring/35 [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a&]:hover:bg-primary-hover",
        secondary: "bg-secondary text-secondary-foreground",
        outline:
          "border-border text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        destructive:
          "border-danger-alert-border bg-danger-alert text-danger-alert-foreground",
        drop: "border-drop-border bg-drop text-drop-foreground",
        superset: "border-superset-border bg-superset text-superset-foreground",
        planned: "border-dashed border-planned-border text-muted-foreground",
        archived: "border-border bg-muted text-muted-foreground",
        info: "bg-selected text-selected-foreground",
        selected: "bg-selected text-selected-foreground",
        unchanged: "bg-transparent px-0 font-medium text-muted-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
