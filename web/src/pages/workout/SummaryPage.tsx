import { useEffect } from "react";
import { Link, useParams } from "react-router";
import { errorMessage, unanswered, useWorkout, useWorkoutSummary } from "@/api";
import { PRList } from "@/components/analytics/PRList";
import { LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { formatVolume } from "@/lib/analytics";
import { entryLoad, entryName, setLabel } from "@/lib/logging";
import { TargetPromptCard } from "./TargetPromptCard";
import { SectionLabel } from "@/components/SectionLabel";

/** Focuses the element as it appears (a stable ref, so only once). */
const focusOnMount = (el: HTMLElement | null) => el?.focus();

/**
 * The finish summary (use cases 6, 9, 11): totals with volume, the PRs this workout set, then every
 * target prompt not answered during the workout, each with Update / Keep. It survives a reload (the
 * summary is fetched).
 *
 * @returns The page.
 */
export function SummaryPage() {
  const { id = "" } = useParams();
  const workout = useWorkout(id);
  const summary = useWorkoutSummary(id).data;
  useEffect(() => {
    document.title = "Workout done · Plate Pusher";
  }, []);
  const w = workout.data;
  const totals = summary?.totals;
  const open = w?.entries.filter(unanswered) ?? [];
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-5 bg-background px-4 py-6 text-foreground">
      <header className="flex flex-col gap-1">
        <SectionLabel as="p" className="m-0">Workout done</SectionLabel>
        {/* Takes focus on arrival, so finishing a workout doesn't leave it on the removed button. */}
        <h1 ref={focusOnMount} tabIndex={-1} className="m-0 font-heading text-3xl font-semibold focus:outline-none">{w ? (w.routine_name ?? "Empty workout") : "Summary"}</h1>
      </header>
      {workout.isError ? (
        <LoadError message={errorMessage(workout.error)} onRetry={() => void workout.refetch()} />
      ) : !w ? (
        <LoadingSection label="summary" />
      ) : (
        <>
          {totals && (
            <dl aria-label="Totals" className="m-0 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {[
                ["Entries done", totals.entries_done],
                ["Skipped", totals.entries_skipped],
                ["Sets", totals.sets],
                ["Reps", totals.reps],
                ["Volume", formatVolume(totals.volume)],
              ].map(([label, value]) => (
                <div key={label} className="flex flex-col gap-1 rounded-xl border bg-card p-3">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="m-0 font-heading text-2xl font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {summary && summary.new_prs.length > 0 && (
            <section aria-labelledby="new-prs" className="flex flex-col gap-3">
              <h2 id="new-prs" className="m-0 text-lg font-semibold text-primary">
                {summary.new_prs.length === 1 ? "1 new PR" : `${summary.new_prs.length} new PRs`}
              </h2>
              <PRList prs={summary.new_prs} label="New PRs" showDate={false} />
            </section>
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
                return (
                  <li key={e.id} className="rounded-xl border bg-card px-3.5 py-2.5">
                    <div className="font-semibold">{entryName(e)}</div>
                    <div className="text-meta text-muted-foreground tabular-nums">
                      {e.status === "skipped" ? "Skipped" : e.sets.map((s) => setLabel(s, entryLoad(e, s.variant_id))).join(", ") || "No sets"}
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
    </main>
  );
}
