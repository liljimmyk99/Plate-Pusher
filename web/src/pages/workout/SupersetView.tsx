import { useState } from "react";
import type { WorkoutEntry } from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { entryName, lastTimeLabel, supersetRounds, variationNote } from "@/lib/logging";
import { memberLetter, styleLabel, variantLabel } from "@/lib/scheme";
import { cn } from "@/lib/utils";
import { HowTo } from "./EntryView";
import { SetRows } from "./SetRows";
import type { Drafts } from "./useDrafts";

/**
 * A superset logged round by round (use case 6; the canvas's superset
 * screen): a round progress bar, then each member stacked (A, B, …) with
 * its target and one set for this round. A drop-set member shows its steps
 * inside the round and Done logs the whole drop. Once every member is
 * logged the next round opens; extra rounds can be added.
 */
export function SupersetView({
  entry,
  drafts,
  weightStep,
  menu,
}: {
  entry: WorkoutEntry;
  drafts: (variantId: string, round: number) => Drafts;
  weightStep: number;
  menu?: React.ReactNode;
}) {
  const rounds = supersetRounds(entry);
  const [extra, setExtra] = useState(0);
  const total = rounds.total + extra;
  const [picked, setPicked] = useState<number | null>(null);
  const round = Math.min(picked ?? rounds.current, total);
  const allDone = rounds.done.every(Boolean) && rounds.done.length === total;
  const members = entry.superset?.members ?? [];
  const skipped = entry.status === "skipped";

  return (
    <section aria-labelledby={`entry-${entry.id}`} className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Badge variant="superset">Superset</Badge>
        <h2 id={`entry-${entry.id}`} className="m-0 min-w-0 flex-1 font-heading text-xl font-bold">
          {entryName(entry)}
        </h2>
        {menu}
      </div>
      {entry.notes && <p className="m-0 text-[13px] text-muted-foreground">{`Note: ${entry.notes}`}</p>}
      {skipped ? (
        <p className="m-0 rounded-xl border border-dashed border-planned-border p-4 text-muted-foreground">Skipped.</p>
      ) : (
        <>
          <div role="group" aria-label="Rounds" className="flex gap-1.5">
            {Array.from({ length: total }, (_, i) => (
              <button
                key={i}
                type="button"
                aria-label={`Round ${i + 1}${rounds.done[i] ? ", done" : ""}`}
                aria-pressed={round === i + 1}
                onClick={() => setPicked(i + 1)}
                className="flex h-11 flex-1 items-center"
              >
                <span
                  className={cn(
                    "block h-1.5 w-full rounded-full",
                    rounds.done[i] ? "bg-primary" : "bg-border",
                    round === i + 1 && "outline-2 outline-offset-2 outline-drop-foreground",
                  )}
                />
              </button>
            ))}
          </div>
          <p className="-mt-2 m-0 text-[13px] text-muted-foreground tabular-nums" aria-live="polite">
            {`Round ${round} of ${total}`}
          </p>

          {members.map((m) => {
            const v = m.variant;
            const d = drafts(v.id, round);
            const letter = memberLetter(m.position);
            const sets = entry.sets.filter((s) => s.variant_id === v.id && s.round_number === round);
            const last = lastTimeLabel(entry.last_sets.filter((s) => s.variant_id === v.id), v.load);
            const note = variationNote(v);
            return (
              <div key={v.id} className="flex flex-col gap-2 rounded-xl border bg-card p-2 sm:p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-semibold">{`${letter} · ${v.exercise_name}${note ? ` · ${note}` : ""}`}</span>
                  {v.style === "drop" ? (
                    <Badge variant="drop">{styleLabel(v)}</Badge>
                  ) : (
                    <span className="text-[13px] text-info tabular-nums">{variantLabel(v)}</span>
                  )}
                </div>
                {v.style === "drop" && <span className="font-mono text-[13px] text-info tabular-nums">{variantLabel(v)}</span>}
                {last && <span className="text-[13px] text-muted-foreground tabular-nums">{last}</span>}
                <HowTo exerciseId={v.exercise_id} variationId={v.variation_id} />
                <SetRows
                  variant={v}
                  sets={sets}
                  rows={d.rows}
                  firstNumber={round}
                  weightStep={weightStep}
                  label={letter}
                  onChange={d.change}
                  onDone={d.done}
                  onUndo={d.undo}
                  onRemoveSegment={d.removeSegment}
                />
              </div>
            );
          })}

          {allDone && round === total && (
            <Button
              variant="outline"
              className="h-12 border-dashed border-planned-border bg-transparent"
              onClick={() => {
                setExtra((x) => x + 1);
                setPicked(total + 1);
              }}
            >
              + Add round
            </Button>
          )}
          {round < total && rounds.done[round - 1] && (
            <Button className="h-12" onClick={() => setPicked(round + 1)}>
              {`Next round (${round + 1} of ${total})`}
            </Button>
          )}
        </>
      )}
    </section>
  );
}
