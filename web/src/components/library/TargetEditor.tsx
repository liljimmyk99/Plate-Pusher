import { useState } from "react";
import { errorMessage, unwrap, useLibMutation, type Variant } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatPounds, parseDuration, parsePounds } from "@/lib/weight";

/**
 * Edits a variant's target load in place: one weight (straight), a time (timed sets) or each step's
 * weight (drop). The change shows in every routine that uses the variant; the scheme never changes.
 *
 * @param props - The variant, `onDone` to close the editor, and `onSaved` with the saved variant.
 * @returns The editor.
 */
export function TargetEditor({ variant, onDone, onSaved }: { variant: Variant; onDone: () => void; onSaved?: (v: Variant) => void }) {
  const timed = variant.tracking === "duration";
  const [fields, setFields] = useState<string[]>(() =>
    variant.style === "drop"
      ? variant.steps.map((s) => formatPounds(s.target_weight))
      : [timed ? String(variant.target_seconds ?? "") : formatPounds(variant.target_weight ?? 0)],
  );
  const [problem, setProblem] = useState<string | null>(null);
  const save = useLibMutation((api, body: { target_weight?: number; target_seconds?: number; step_weights?: number[] }) =>
    unwrap(api.PATCH("/v1/variants/{id}", { params: { path: { id: variant.id } }, body })),
  );
  /**
   * Saves the target, or says what is wrong with it. An empty weight is 0 (BW, or Unassisted)
   * unless the exercise is weighted.
   */
  const submit = () => {
    if (timed) {
      const s = parseDuration(fields[0]);
      if (s === null) return setProblem("Enter a time, such as 45 or 1:30.");
      return save.mutate({ target_seconds: s }, { onSuccess: (v) => (onSaved?.(v), onDone()) });
    }
    const ws = fields.map((f) => (f.trim() === "" && variant.load !== "weighted" ? 0 : parsePounds(f)));
    if (ws.some((w) => w === null)) return setProblem("Enter weights in pounds, such as 135 or 2.5.");
    const weights = ws as number[];
    save.mutate(variant.style === "drop" ? { step_weights: weights } : { target_weight: weights[0] }, {
      onSuccess: (v) => (onSaved?.(v), onDone()),
    });
  };
  /**
   * The accessible name of a field.
   *
   * @param i - The field's index: the step, for a drop set.
   * @returns The name.
   */
  const label = (i: number) =>
    variant.style === "drop" ? `Target weight, step ${i + 1}` : timed ? "Target seconds" : "Target weight";
  return (
    // Not a <form>: the routine editor shows this inside its own form, and
    // forms can't nest. Enter in a field saves, as a form would.
    <div
      role="group"
      className="flex flex-col gap-2"
      aria-label={`Target for ${variant.display_name}`}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          setProblem(null);
          submit();
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        {fields.map((f, i) => (
          <Input
            key={i}
            aria-label={label(i)}
            inputMode={timed ? "numeric" : "decimal"}
            value={f}
            onChange={(e) => setFields(fields.map((x, j) => (j === i ? e.target.value : x)))}
            className="h-11 w-20 text-center font-semibold tabular-nums"
          />
        ))}
        <span className="text-meta text-muted-foreground">{timed ? "s" : "lb"}</span>
      </div>
      {(problem || save.isError) && <ErrorAlert>{problem ?? errorMessage(save.error)}</ErrorAlert>}
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          disabled={save.isPending}
          onClick={() => {
            setProblem(null);
            submit();
          }}
        >
          Save target
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
