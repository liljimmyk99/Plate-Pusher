import { useState } from "react";
import { errorMessage, newClientId, useExercise, useExpandShorthand, type WorkoutEntry } from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { lastTimeLabel } from "@/lib/logging";
import { variantLabel } from "@/lib/scheme";
import { SetRows } from "./SetRows";
import type { Drafts } from "./useDrafts";

/**
 * The variation's how-to notes under its name, as a collapsible line (use case 2).
 *
 * @param props - The exercise's and the variation's ids.
 * @returns The notes, or nothing without any.
 */
export function HowTo({ exerciseId, variationId }: { exerciseId: string; variationId?: string }) {
  const exercise = useExercise(exerciseId).data;
  const notes = exercise?.variations.find((x) => x.id === variationId)?.notes ?? "";
  if (!notes) return null;
  const lines = notes.split("\n").filter((l) => l.trim());
  return (
    <details className="rounded-lg text-sm text-muted-foreground">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-link">How to do it</summary>
      <ul className="m-0 flex list-disc flex-col gap-1 pl-5">
        {lines.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </ul>
    </details>
  );
}

/**
 * One isolated entry on the workout screen: the exercise as the title with the variation on its own
 * line (so a long name never wraps the header), the target (`3 × 10 @ 135`), last time's numbers
 * and the how-to notes, then the set rows, Add set / Add drop, and the shorthand field.
 *
 * @param props - The entry and its workout, its draft rows, the weight step, and the entry's
 *   menu.
 * @returns The entry.
 */
export function EntryView({
  workoutId,
  entry,
  drafts,
  weightStep,
  menu,
}: {
  workoutId: string;
  entry: WorkoutEntry;
  drafts: Drafts;
  weightStep: number;
  menu?: React.ReactNode;
}) {
  const v = entry.variant!;
  const [shorthand, setShorthand] = useState("");
  const [shortError, setShortError] = useState<string | null>(null);
  const expand = useExpandShorthand();
  const last = lastTimeLabel(entry.last_sets, v.load);
  const skipped = entry.status === "skipped";

  /** Logs the sets the shorthand says, or shows what is wrong with it. */
  const addShorthand = () => {
    if (!shorthand.trim()) return;
    setShortError(null);
    expand.mutate(
      { workoutId, entryId: entry.id, shorthand, clientId: newClientId() },
      { onSuccess: () => setShorthand(""), onError: (err) => setShortError(errorMessage(err)) },
    );
  };

  return (
    <section aria-labelledby={`entry-${entry.id}`} className="flex flex-col gap-3.5">
      <div className="flex items-start gap-2.5">
        <div className="min-w-0 flex-1">
          <h2 id={`entry-${entry.id}`} className="m-0 font-heading text-2xl leading-tight font-semibold tracking-[-0.01em]">
            {v.exercise_name}
          </h2>
          {v.shown_variation_name && <p className="m-0 mt-0.5 text-[15px] font-semibold text-chart-3">{v.shown_variation_name}</p>}
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <Badge variant="info" className="text-sm tabular-nums" aria-label={`Target ${variantLabel(v)}`}>
              {variantLabel(v)}
            </Badge>
            {last && <span className="text-meta text-muted-foreground tabular-nums">{last}</span>}
          </div>
          {entry.swapped_from && (
            <p className="m-0 mt-1 text-meta text-muted-foreground">{`Swapped from ${entry.swapped_from.display_name}`}</p>
          )}
          {entry.notes && <p className="m-0 mt-1 text-meta text-muted-foreground">{`Note: ${entry.notes}`}</p>}
        </div>
        {menu}
      </div>
      <HowTo exerciseId={v.exercise_id} variationId={v.variation_id} />

      {skipped ? (
        <p className="m-0 rounded-xl border border-dashed border-planned-border p-4 text-muted-foreground">Skipped</p>
      ) : (
        <>
          <SetRows
            variant={v}
            sets={entry.sets}
            rows={drafts.rows}
            weightStep={weightStep}
            onChange={drafts.change}
            onDone={(row) => drafts.done(row)}
            onUndo={drafts.undo}
            onRemoveSegment={drafts.removeSegment}
          />
          <div className="flex gap-2">
            <Button variant="outline" className="h-12 min-w-0 flex-1 px-2 border-dashed border-planned-border bg-transparent" onClick={drafts.addSet}>
              + Add set
            </Button>
            {drafts.rows.length > 0 && (
              <Button variant="outline" className="h-12 min-w-0 flex-1 px-2 border-dashed border-planned-border bg-transparent" onClick={drafts.removeSet}>
                − Remove set
              </Button>
            )}
            {v.tracking === "weight_reps" && drafts.rows.length > 0 && (
              <Button
                variant="outline"
                className="h-12 min-w-0 flex-1 px-2 border-dashed border-planned-border bg-transparent"
                onClick={drafts.addDrop}
              >
                ↓ Add drop
              </Button>
            )}
          </div>
          <form
            className="flex flex-col gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              addShorthand();
            }}
          >
            <label htmlFor={`short-${entry.id}`} className="text-xs font-semibold text-muted-foreground">
              Shorthand
            </label>
            <div className="flex gap-2">
              <input
                id={`short-${entry.id}`}
                value={shorthand}
                onChange={(e) => setShorthand(e.target.value)}
                placeholder="3x10 @135 or 10@135 > 8@115"
                autoComplete="off"
                aria-invalid={Boolean(shortError)}
                aria-describedby={shortError ? `short-err-${entry.id}` : undefined}
                className="h-12 min-w-0 flex-1 rounded-lg border border-input bg-card px-3 font-mono text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/35"
              />
              <Button type="submit" variant="secondary" className="h-12" disabled={expand.isPending}>
                Add
              </Button>
            </div>
            {shortError && (
              <p id={`short-err-${entry.id}`} role="alert" className="m-0 text-sm text-danger-alert-foreground">
                {shortError}
              </p>
            )}
          </form>
        </>
      )}
    </section>
  );
}
