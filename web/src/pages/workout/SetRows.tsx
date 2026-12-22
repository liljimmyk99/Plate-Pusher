import { Check, Minus, Plus, RotateCw, X } from "lucide-react";
import type { LoggedSet, Variant } from "@/api";
import { FailureToggle } from "@/components/FailureToggle";
import { Button } from "@/components/ui/button";
import { setLabel, stepWeightText, type DraftRow, type DraftSegment } from "@/lib/logging";
import { cn } from "@/lib/utils";

/**
 * Weight field label by load type: what the number means.
 *
 * @param v - The variant.
 * @returns The label.
 */
function weightLabel(v: Pick<Variant, "load">) {
  return v.load === "bodyweight" ? "Added lb" : v.load === "assisted" ? "Assist lb" : "lb";
}

/**
 * The set rows of one variant on the workout screen (web/AGENTS.md "Workout"): logged sets (orange
 * tint, check, tap to undo), then the rows still to do (steppers and Done), with failed saves shown
 * on the row with Retry. Every control is at least 48px tall.
 *
 * @param props - The variant, its logged sets, the rows still to do, how to number and name them,
 *   and the handlers.
 * @returns The list.
 */
export function SetRows({
  variant,
  sets,
  rows,
  firstNumber = 1,
  weightStep,
  label,
  onChange,
  onDone,
  onUndo,
  onRemoveSegment,
}: {
  variant: Variant;
  sets: LoggedSet[];
  rows: DraftRow[];
  /** The number shown on the first logged set. */
  firstNumber?: number;
  /** Hundredths of a pound the − / + buttons move by. */
  weightStep: number;
  /** Prefix for accessible names, e.g. "A" for a superset member. */
  label?: string;
  onChange: (rowKey: string, segments: DraftSegment[]) => void;
  onDone: (row: DraftRow) => void;
  onUndo: (set: LoggedSet) => void;
  onRemoveSegment?: (rowKey: string, index: number) => void;
}) {
  const timed = variant.tracking === "duration";
  const prefix = label ? `${label}, ` : "";
  return (
    <ol aria-label={`${prefix}Sets`} className="@container m-0 flex list-none flex-col gap-2 p-0">
      {sets.map((s, i) => {
        const n = firstNumber + i;
        return (
          <li
            key={s.id}
            className="flex min-h-12 items-center gap-2 rounded-xl border border-drop-border bg-drop px-1.5 py-1"
            aria-label={`${prefix}Set ${n} done: ${setLabel(s, variant.load)}`}
          >
            <span className="w-6 text-center font-semibold text-drop-foreground tabular-nums">{n}</span>
            <span className="flex-1 pl-2 text-lg font-semibold tabular-nums">{setLabel(s, variant.load)}</span>
            <Button
              variant="ghost"
              className="h-12 w-19 text-primary"
              aria-label={`${prefix}Undo set ${n}`}
              onClick={() => onUndo(s)}
            >
              <Check aria-hidden className="size-6" />
            </Button>
          </li>
        );
      })}
      {rows.map((row, i) => {
        const n = firstNumber + sets.length + i;
        const busy = row.status === "saving";
        const failed = row.status === "failed";
        const name = `${prefix}set ${n}`;
        return (
          <li
            key={row.key}
            aria-label={`${prefix}Set ${n}`}
            className={cn(
              "flex flex-col gap-1.5 rounded-xl border p-1",
              failed ? "border-danger-alert-border bg-danger-alert" : "border-border bg-card",
            )}
          >
            {row.segments.map((seg, si) => (
              <div key={si} className="flex items-center gap-1">
                <span className="w-5 shrink-0 text-center font-semibold text-muted-foreground tabular-nums" aria-hidden>
                  {si === 0 ? n : "↳"}
                </span>
                {!timed && (
                  <div className="flex min-w-0 flex-1 items-center rounded-lg bg-muted ring-1 ring-input">
                    <Button
                      variant="ghost"
                      className="h-12 w-11 text-xl"
                      aria-label={`Less weight, ${name}${si ? ` step ${si + 1}` : ""}`}
                      disabled={busy}
                      onClick={() => onChange(row.key, replace(row.segments, si, { ...seg, weight: stepWeightText(seg.weight, -weightStep) }))}
                    >
                      <Minus aria-hidden />
                    </Button>
                    <input
                      aria-label={`${weightLabel(variant)}, ${name}${si ? ` step ${si + 1}` : ""}`}
                      inputMode="decimal"
                      value={seg.weight}
                      disabled={busy}
                      onChange={(e) => onChange(row.key, replace(row.segments, si, { ...seg, weight: e.target.value }))}
                      className="w-10 min-w-0 flex-1 border-0 bg-transparent px-0 text-center text-lg font-semibold @max-[21rem]:text-base tabular-nums outline-none focus-visible:ring-[3px] focus-visible:ring-ring/35"
                    />
                    <Button
                      variant="ghost"
                      className="h-12 w-11 text-xl"
                      aria-label={`More weight, ${name}${si ? ` step ${si + 1}` : ""}`}
                      disabled={busy}
                      onClick={() => onChange(row.key, replace(row.segments, si, { ...seg, weight: stepWeightText(seg.weight, weightStep) }))}
                    >
                      <Plus aria-hidden />
                    </Button>
                  </div>
                )}
                <input
                  aria-label={`${timed ? "Seconds" : "Reps"}, ${name}${si ? ` step ${si + 1}` : ""}`}
                  inputMode="numeric"
                  value={seg.amount}
                  placeholder={seg.failure ? "F" : undefined}
                  disabled={busy}
                  onChange={(e) => onChange(row.key, replace(row.segments, si, { ...seg, amount: e.target.value }))}
                  className={cn(
                    "h-12 rounded-lg border border-input bg-muted text-center text-lg font-semibold tabular-nums outline-none focus-visible:ring-[3px] focus-visible:ring-ring/35",
                    timed ? "min-w-0 flex-1" : "w-10 shrink-0",
                  )}
                />
                <FailureToggle
                  pressed={!!seg.failure}
                  label={`${name}${si ? ` step ${si + 1}` : ""}`}
                  disabled={busy}
                  onChange={(failure) => onChange(row.key, replace(row.segments, si, { ...seg, failure }))}
                />
                {si === 0 ? (
                  <Button
                    className="h-12 w-14 gap-1 px-1 text-base font-semibold"
                    disabled={busy}
                    aria-label={failed ? `Retry ${name}` : `Done, ${name}`}
                    onClick={() => onDone(row)}
                  >
                    {busy ? "Saving" : failed ? <><RotateCw aria-hidden className="size-3.5" /><span className="text-meta">Retry</span></> : "Done"}
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    className="h-12 w-14 text-muted-foreground"
                    aria-label={`Remove step ${si + 1}, ${name}`}
                    disabled={busy}
                    onClick={() => onRemoveSegment?.(row.key, si)}
                  >
                    <X aria-hidden />
                  </Button>
                )}
              </div>
            ))}
            {failed && (
              <p role="alert" className="m-0 px-2 pb-1 text-sm text-danger-alert-foreground">
                {`Not saved: ${row.error ?? "try again."}`}
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Replaces one item of a list.
 *
 * @param list - The list.
 * @param i - The item's index.
 * @param value - The new item.
 * @returns A new list.
 */
function replace<T>(list: T[], i: number, value: T): T[] {
  return list.map((x, j) => (j === i ? value : x));
}
