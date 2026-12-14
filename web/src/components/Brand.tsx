import { cn } from "@/lib/utils";

const sizes = {
  sm: { root: "min-w-0 gap-2", mark: "size-7 flex-none", name: "truncate text-base" },
  md: { root: "gap-2.5", mark: "size-7 flex-none", name: "text-lg" },
  lg: { root: "gap-3", mark: "size-10 flex-none", name: "text-2xl tracking-[-0.02em]" },
} as const;

/**
 * The Plate Pusher mark: an orange plate ring with a blue centre, from the
 * design canvas. The colours are the fixed brand tokens, never the accent.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" aria-hidden="true" focusable="false" className={className}>
      <circle cx="18" cy="18" r="15" fill="none" stroke="var(--brand)" strokeWidth="4" />
      <circle cx="18" cy="18" r="5" fill="var(--brand-dot)" />
    </svg>
  );
}

/**
 * The mark plus the wordmark in Space Grotesk. `hideName` keeps the wordmark
 * for screen readers only (the collapsed rail).
 */
export function Brand({ size = "md", hideName = false }: { size?: keyof typeof sizes; hideName?: boolean }) {
  const s = sizes[size];
  return (
    <div data-slot="brand" className={cn("flex items-center text-foreground", s.root)}>
      <BrandMark className={s.mark} />
      <span className={cn("font-heading font-semibold", s.name, hideName && "sr-only")}>Plate Pusher</span>
    </div>
  );
}
