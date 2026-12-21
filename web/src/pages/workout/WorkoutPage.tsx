import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { errorMessage, unanswered, useCurrentWorkout, useDeleteWorkout, useFinishWorkout, type Workout, type WorkoutEntry } from "@/api";
import { LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Toaster } from "@/components/ui/sonner";
import { useWakeLock } from "@/hooks/useWakeLock";
import { elapsedLabel, entryName, entryProgress, firstOpenEntry } from "@/lib/logging";
import { savedKeepAwake, savedWeightStep } from "@/lib/loggingPrefs";
import { variantLabel } from "@/lib/scheme";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { AddEntryDialogs, EntryMenu, WorkoutMenu, type AddMode } from "./Deviations";
import { EntryView } from "./EntryView";
import { SupersetView } from "./SupersetView";
import { TargetPromptCard } from "./TargetPromptCard";
import { useDraftStore } from "./useDrafts";
import { SectionLabel } from "@/components/SectionLabel";

/** A clock that ticks once a second while mounted. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** The full-screen frame of the workout screen (no dock or tab bar; phone-first). */
function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col bg-background text-foreground">
      {children}
      <Toaster />
    </div>
  );
}

/**
 * The workout screen (use case 6), phone-first: the workout in progress,
 * resumed from the server on any device. One entry at a time with the full
 * list a tap away; every set saves as it is logged.
 */
export function WorkoutPage() {
  const current = useCurrentWorkout();
  const { refetch } = current;
  useEffect(() => {
    document.title = "Workout · Plate Pusher";
    // Always ask the server on arrival, replacing any older answer still in
    // flight (one sent before a workout was started elsewhere, say).
    void refetch({ cancelRefetch: true });
  }, [refetch]);
  if (current.isPending || (!current.data && current.isFetching)) {
    return (
      <Frame>
        <div className="p-4">
          <LoadingSection label="workout" />
        </div>
      </Frame>
    );
  }
  if (current.isError) {
    return (
      <Frame>
        <div className="p-4">
          <LoadError message={errorMessage(current.error)} onRetry={() => void current.refetch()} />
        </div>
      </Frame>
    );
  }
  if (!current.data) {
    return (
      <Frame>
        <div className="flex flex-col items-start gap-3 p-6">
          <h1 className="m-0 font-heading text-2xl font-semibold">No workout in progress</h1>
          <p className="m-0 text-muted-foreground">Start one from a routine, or an empty workout, on Today</p>
          <Button asChild>
            <Link to="/">Go to Today</Link>
          </Button>
        </div>
      </Frame>
    );
  }
  return <WorkoutScreen key={current.data.id} workout={current.data} />;
}

export function WorkoutScreen({ workout }: { workout: Workout }) {
  const navigate = useNavigate();
  const now = useNow();
  const [weightStep] = useState(savedWeightStep);
  const [keepAwake] = useState(savedKeepAwake);
  useWakeLock(keepAwake);
  const drafts = useDraftStore(workout.id, weightStep);
  const [index, setIndex] = useState(() => firstOpenEntry(workout));
  const [listOpen, setListOpen] = useState(false);
  const [addMode, setAddMode] = useState<AddMode>(null);
  const finish = useFinishWorkout();
  const discard = useDeleteWorkout();
  const [discardOpen, setDiscardOpen] = useState(false);

  const entries = workout.entries;
  const i = Math.min(index, Math.max(entries.length - 1, 0));
  const entry: WorkoutEntry | undefined = entries[i];
  const doneCount = entries.filter((e) => entryProgress(e).complete).length;
  const pct = entries.length ? Math.round((doneCount / entries.length) * 100) : 0;
  const title = workout.routine_name ?? "Empty workout";
  const next = entries[i + 1];
  // The prompt for the most recent finished entry with a different load:
  // shown inline above the current entry, never as a blocking dialog.
  const prompted = entries.filter((e) => unanswered(e) && entryProgress(e).complete);
  const prompt = prompted.find((e) => e.id === entry?.id) ?? prompted.at(-1);

  const onFinish = () =>
    finish.mutate(workout.id, {
      onSuccess: () => void navigate(`/workout/${workout.id}/summary`),
      onError: (err) => toast.error(errorMessage(err)),
    });

  return (
    <Frame>
      <header className="flex items-center gap-2 border-b border-sidebar-border px-3 pt-3 pb-2.5">
        <WorkoutMenu
          workout={workout}
          onAdd={setAddMode}
          extra={
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setDiscardOpen(true)}>
                Discard workout
              </DropdownMenuItem>
            </>
          }
        />
        <div className="min-w-0 flex-1 text-center">
          <h1 className="m-0 truncate font-heading text-lg font-semibold">{title}</h1>
          <p className="m-0 text-xs text-muted-foreground tabular-nums">
            {[elapsedLabel(workout.started_at, now), entries.length ? `entry ${i + 1} of ${entries.length}` : "no entries yet"]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <Button variant="ghost" className="bg-accent px-3.5 font-semibold text-drop-foreground" disabled={finish.isPending} onClick={onFinish}>
          Finish
        </Button>
      </header>
      <div
        className="h-1 bg-muted"
        role="progressbar"
        aria-label="Entries done"
        aria-valuemin={0}
        aria-valuemax={entries.length}
        aria-valuenow={doneCount}
      >
        <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
      </div>

      <main className="flex flex-1 flex-col gap-3.5 px-4 py-4">
        {prompt && (
          <TargetPromptCard
            key={prompt.id}
            workoutId={workout.id}
            entry={prompt}
            eyebrow={prompt.id === entry?.id ? undefined : `Last entry · ${entryName(prompt)}`}
          />
        )}
        {!entry ? (
          <div className="flex flex-col gap-3 rounded-xl border border-dashed border-planned-border p-5">
            <p className="m-0 font-semibold">No exercises yet</p>
            <p className="m-0 text-sm text-muted-foreground">Add an exercise or a superset to start logging</p>
            <div className="flex flex-wrap gap-2">
              <Button className="h-12" onClick={() => setAddMode("exercise")}>
                + Add exercise
              </Button>
              <Button variant="outline" className="h-12" onClick={() => setAddMode("superset")}>
                + Add superset
              </Button>
            </div>
          </div>
        ) : entry.variant ? (
          <EntryView
            key={`${entry.id}:${entry.variant.id}`}
            workoutId={workout.id}
            entry={entry}
            drafts={drafts(entry, entry.variant)}
            weightStep={weightStep}
            menu={<EntryMenu workoutId={workout.id} entry={entry} />}
          />
        ) : (
          <SupersetView
            key={entry.id}
            entry={entry}
            weightStep={weightStep}
            menu={<EntryMenu workoutId={workout.id} entry={entry} />}
            drafts={(variantId, round) => drafts(entry, entry.superset!.members.find((m) => m.variant.id === variantId)!.variant, { round })}
          />
        )}

        {next && (
          <div className="flex flex-col gap-1.5 rounded-xl border bg-card p-3.5">
            <div className="flex items-center gap-2">
              <SectionLabel>Up next</SectionLabel>
              {next.variant?.style === "drop" && <Badge variant="drop">Drop set</Badge>}
              {next.superset && <Badge variant="superset">Superset</Badge>}
            </div>
            <div className="font-semibold">{next.variant ? next.variant.exercise_name : entryName(next)}</div>
            {next.variant?.shown_variation_name && <div className="text-meta text-chart-3">{next.variant.shown_variation_name}</div>}
            {next.variant && <div className="font-mono text-meta text-muted-foreground tabular-nums">{variantLabel(next.variant)}</div>}
          </div>
        )}
      </main>

      <footer className="sticky bottom-0 flex gap-2 border-t border-sidebar-border bg-sidebar px-3 pt-2.5 pb-6">
        <Button variant="outline" className="h-12 w-14 bg-transparent" aria-label="Previous entry" disabled={i <= 0} onClick={() => setIndex(i - 1)}>
          <ChevronLeft aria-hidden />
        </Button>
        <Button variant="outline" className="h-12 flex-1 bg-transparent" onClick={() => setListOpen(true)}>
          All entries
        </Button>
        <Button
          variant="outline"
          className="h-12 w-14 bg-transparent"
          aria-label="Next entry"
          disabled={i >= entries.length - 1}
          onClick={() => setIndex(i + 1)}
        >
          <ChevronRight aria-hidden />
        </Button>
      </footer>

      <AlertDialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard this workout?</AlertDialogTitle>
            <AlertDialogDescription>
              {`Every set logged in ${title} is deleted. This can't be undone. Routines and targets don't change.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep logging</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() =>
                discard.mutate(workout.id, {
                  onSuccess: () => {
                    toast("Workout discarded.");
                    void navigate("/");
                  },
                  onError: (err) => toast.error(errorMessage(err)),
                })
              }
            >
              Discard workout
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AddEntryDialogs
        workout={workout}
        mode={addMode}
        onClose={() => setAddMode(null)}
        onAdded={(n) => {
          setAddMode(null);
          setIndex(n);
        }}
      />

      <Sheet open={listOpen} onOpenChange={setListOpen}>
        <SheetContent side="bottom" className="mx-auto max-h-[85dvh] max-w-xl overflow-y-auto sm:rounded-t-xl sm:border-x">
          <SheetHeader>
            <SheetTitle>All entries</SheetTitle>
            <SheetDescription>{`${doneCount} of ${entries.length} done`}</SheetDescription>
          </SheetHeader>
          <ol aria-label="Entries" className="m-0 flex list-none flex-col gap-2 p-4 pt-0">
            {entries.map((e, j) => {
              const p = entryProgress(e);
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setIndex(j);
                      setListOpen(false);
                    }}
                    className={cn(
                      "flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card px-3.5 text-left",
                      j === i && "border-primary",
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{entryName(e)}</span>
                      <span className="block text-meta text-muted-foreground tabular-nums">
                        {e.status === "skipped" ? "Skipped" : `${p.logged} of ${p.planned} sets`}
                      </span>
                    </span>
                    {p.complete && e.status !== "skipped" && <Badge>Done</Badge>}
                  </button>
                </li>
              );
            })}
          </ol>
        </SheetContent>
      </Sheet>
    </Frame>
  );
}
