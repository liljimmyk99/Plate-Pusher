import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

const STEPS = [
  { id: "upload", label: "Upload" },
  { id: "review", label: "Review" },
  { id: "import", label: "Import" },
] as const;

export type ImportStep = (typeof STEPS)[number]["id"];

/**
 * Upload → Review → Import: where the user is in an import.
 *
 * @param props - The step the user is on.
 * @returns The list of steps.
 */
export function ImportSteps({ step }: { step: ImportStep }) {
  const at = STEPS.findIndex((s) => s.id === step);
  return (
    <ol aria-label="Import steps" className="m-0 flex list-none flex-wrap items-center gap-2 p-0 text-sm">
      {STEPS.map((s, i) => (
        <li
          key={s.id}
          aria-current={i === at ? "step" : undefined}
          className={cn("flex items-center gap-2 rounded-full border px-3 py-1", i === at ? "border-primary text-foreground" : "text-muted-foreground")}
        >
          <span className="flex size-5 items-center justify-center rounded-full bg-muted text-xs" aria-hidden="true">
            {i < at ? <Check className="size-3" /> : i + 1}
          </span>
          {s.label}
          {i < at && <span className="sr-only"> (done)</span>}
        </li>
      ))}
    </ol>
  );
}
