import { useEffect } from "react";
import { Link, useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { errorMessage, summaryKey, unanswered, useWorkout, type WorkoutSummary } from "@/api";
import { LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { entryName, setLabel } from "@/lib/logging";
import { TargetPromptCard } from "./TargetPromptCard";

/**
 * The finish summary (use case 6, 9): totals, then every target prompt not
 * answered during the workout, each with Update / Keep. New PRs join in M3.
 */
export function SummaryPage() {
  const { id = "" } = useParams();
  const workout = useWorkout(id);
  // The totals come from the finish call; after a reload only the workout is left.
  const summary = useQueryClient().getQueryData<WorkoutSummary>(summaryKey(id));
  useEffect(() => {
    document.title = "Workout done · Plate Pusher";
  }, []);
  const w = workout.data;
  const totals = summary?.totals;
  const open = w?.entries.filter(unanswered) ?? [];
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-5 bg-background px-4 py-6 text-foreground">
      <header className="flex flex-col gap-1">
        <p className="m-0 text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">Workout done</p>
        <h1 className="m-0 font-heading text-[28px] font-bold">{w ? (w.routine_name ?? "Empty workout") : "Summary"}</h1>
      </header>
      {workout.isError ? (
        <LoadError message={errorMessage(workout.error)} onRetry={() => void workout.refetch()} />
      ) : !w ? (
        <LoadingSection label="summary" />
      ) : (
        <>
          {totals && (
            <dl aria-label="Totals" className="m-0 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {[
                ["Entries done", totals.entries_done],
                ["Skipped", totals.entries_skipped],
                ["Sets", totals.sets],
                ["Reps", totals.reps],
              ].map(([label, value]) => (
                <div key={label} className="flex flex-col gap-1 rounded-xl border bg-card p-3">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="m-0 font-heading text-2xl font-bold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {open.length > 0 && (
            <section aria-labelledby="prompts" className="flex flex-col gap-3">
              <h2 id="prompts" className="m-0 text-lg font-semibold">
                {open.length === 1 ? "1 target to review" : `${open.length} targets to review`}
              </h2>
              {open.map((e) => (
                <TargetPromptCard key={e.id} workoutId={w.id} entry={e} />
              ))}
            </section>
          )}
          <section aria-labelledby="entries" className="flex flex-col gap-2">
            <h2 id="entries" className="m-0 text-lg font-semibold">
              Entries
            </h2>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {w.entries.map((e) => {
                const load = e.variant?.load ?? e.superset?.members[0]?.variant.load ?? "weighted";
                return (
                  <li key={e.id} className="rounded-xl border bg-card px-3.5 py-2.5">
                    <div className="font-semibold">{entryName(e)}</div>
                    <div className="text-[13px] text-muted-foreground tabular-nums">
                      {e.status === "skipped" ? "Skipped" : e.sets.map((s) => setLabel(s, load)).join(", ") || "No sets"}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
          <Button asChild className="h-12">
            <Link to="/">Done</Link>
          </Button>
        </>
      )}
      <Toaster />
    </div>
  );
}
