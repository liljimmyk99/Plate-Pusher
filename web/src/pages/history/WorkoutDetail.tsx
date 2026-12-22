import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  errorMessage,
  newClientId,
  useDeleteSet,
  useDeleteWorkout,
  useLogSet,
  useUpdateSet,
  useUpdateWorkout,
  useWorkout,
  type LoggedSet,
  type Variant,
  type Workout,
  type WorkoutEntry,
} from "@/api";
import { ErrorAlert, LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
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
import { ShareDialog } from "@/components/share/ShareDialog";
import { FailureToggle } from "@/components/FailureToggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { durationLabel, longDateLabel, timeLabel } from "@/lib/dates";
import { entryName, planSegments, rowToSegments, setLabel, setToSegments, type DraftSegment } from "@/lib/logging";
import { memberLetter, variantLabel } from "@/lib/scheme";
import { toast } from "@/lib/toast";
import { StackedLabel } from "@/components/FormField";

/**
 * Shows a failed change as a toast.
 *
 * @param err - What the change failed with.
 * @returns The toast's id.
 */
const fail = (err: unknown) => toast.error(errorMessage(err));

/**
 * A superset's sets as rounds: "A 30 × 12 · B 12@60 > 10@50".
 *
 * @param e - The superset entry.
 * @returns Each round's number and text, in order.
 */
function roundsOf(e: WorkoutEntry): { round: number; text: string }[] {
  const members = e.superset?.members ?? [];
  const rounds = [...new Set(e.sets.map((s) => s.round_number ?? s.set_number))].sort((a, b) => a - b);
  return rounds.map((r) => ({
    round: r,
    text: members
      .map((m) => {
        const s = e.sets.find((x) => x.variant_id === m.variant.id && (x.round_number ?? x.set_number) === r);
        return s ? `${memberLetter(m.position)} ${setLabel(s, m.variant.load)}` : null;
      })
      .filter(Boolean)
      .join(" · "),
  }));
}

/**
 * Edits one logged set's segments in place (history edit). Never changes a target.
 *
 * @param props - The set, its entry and workout, and the variant it was done as.
 * @returns The row of fields.
 */
function SetEditor({ workoutId, entry, set, variant }: { workoutId: string; entry: WorkoutEntry; set: LoggedSet; variant: Variant }) {
  const [segs, setSegs] = useState<DraftSegment[]>(() => setToSegments(set));
  const [problem, setProblem] = useState<string | null>(null);
  const update = useUpdateSet();
  const remove = useDeleteSet();
  const timed = variant.tracking === "duration";
  const label = `${variant.display_name} set ${set.round_number ?? set.set_number}`;
  /** Saves the set, or says what is wrong with it. */
  const save = () => {
    const out = rowToSegments({ key: set.id, status: "pending", segments: segs }, variant);
    if (typeof out === "string") return setProblem(out);
    setProblem(null);
    update.mutate({ workoutId, entryId: entry.id, setId: set.id, segments: out }, { onError: fail });
  };
  return (
    <li className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {segs.map((g, i) => (
          <span key={i} className="flex items-center gap-1">
            {i > 0 && <span aria-hidden>›</span>}
            {!timed && (
              <Input
                aria-label={`Weight, ${label}${i ? ` step ${i + 1}` : ""}`}
                inputMode="decimal"
                className="w-20"
                value={g.weight}
                onChange={(e) => setSegs(segs.map((x, j) => (j === i ? { ...x, weight: e.target.value } : x)))}
              />
            )}
            <Input
              aria-label={`${timed ? "Seconds" : "Reps"}, ${label}${i ? ` step ${i + 1}` : ""}`}
              inputMode="numeric"
              className="w-16"
              value={g.amount}
              placeholder={g.failure ? "F" : undefined}
              onChange={(e) => setSegs(segs.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))}
            />
            <FailureToggle
              pressed={!!g.failure}
              label={`${label}${i ? ` step ${i + 1}` : ""}`}
              onChange={(failure) => setSegs(segs.map((x, j) => (j === i ? { ...x, failure } : x)))}
              className="h-9 w-9"
            />
          </span>
        ))}
        <Button variant="outline" disabled={update.isPending} onClick={save} aria-label={`Save ${label}`}>
          Save
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Delete ${label}`}
          onClick={() => remove.mutate({ workoutId, entryId: entry.id, setId: set.id }, { onError: fail })}
        >
          <Trash2 aria-hidden />
        </Button>
      </div>
      {problem && <p className="m-0 text-sm text-danger-alert-foreground">{problem}</p>}
    </li>
  );
}

/**
 * One entry: what it was, what was planned and its sets, or their fields while editing.
 *
 * @param props - The workout, the entry, and whether it is being edited.
 * @returns The entry.
 */
function EntryBlock({ workout, entry, editing }: { workout: Workout; entry: WorkoutEntry; editing: boolean }) {
  const logSet = useLogSet();
  const v = entry.variant;
  const load = v?.load ?? entry.superset?.members[0]?.variant.load ?? "weighted";
  return (
    <li className="flex flex-col gap-2 rounded-xl border bg-card px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{entryName(entry)}</span>
        {entry.superset && <Badge variant="superset">Superset</Badge>}
        {v?.style === "drop" && <Badge variant="drop">Drop set</Badge>}
        {entry.status === "skipped" && <Badge variant="planned">Skipped</Badge>}
        {entry.swapped_from && <Badge variant="outline">{`Swapped from ${entry.swapped_from.display_name}`}</Badge>}
        {entry.ad_hoc && <Badge variant="outline">Added</Badge>}
      </div>
      {v && <span className="text-meta text-info tabular-nums">{`Planned ${variantLabel(v)}`}</span>}
      {entry.notes && <span className="text-meta text-muted-foreground">{`Note: ${entry.notes}`}</span>}
      {editing ? (
        <ol aria-label={`Sets of ${entryName(entry)}`} className="m-0 flex list-none flex-col gap-2 p-0">
          {entry.sets.map((s) => {
            const sv = v ?? entry.superset!.members.find((m) => m.variant.id === s.variant_id)?.variant;
            return sv ? <SetEditor key={s.id} workoutId={workout.id} entry={entry} set={s} variant={sv} /> : null;
          })}
          {v && (
            <li>
              <Button
                variant="outline"
                className="border-dashed border-planned-border bg-transparent"
                onClick={() => {
                  const seg = entry.sets.at(-1) ? setToSegments(entry.sets.at(-1)!) : planSegments(v);
                  const out = rowToSegments({ key: "new", status: "pending", segments: seg }, v);
                  if (typeof out === "string") return;
                  logSet.mutate({ workoutId: workout.id, entryId: entry.id, body: { client_id: newClientId(), segments: out } }, { onError: fail });
                }}
              >
                + Add set
              </Button>
            </li>
          )}
        </ol>
      ) : entry.superset ? (
        <ol aria-label={`Rounds of ${entryName(entry)}`} className="m-0 flex list-none flex-col gap-1 p-0 text-sm tabular-nums">
          {roundsOf(entry).map((r) => (
            <li key={r.round}>{`Round ${r.round}: ${r.text}`}</li>
          ))}
        </ol>
      ) : (
        entry.sets.length > 0 && (
          <ol aria-label={`Sets of ${entryName(entry)}`} className="m-0 flex list-none flex-col gap-1 p-0 text-sm tabular-nums">
            {entry.sets.map((s) => (
              <li key={s.id}>{`Set ${s.set_number}: ${setLabel(s, load)}`}</li>
            ))}
          </ol>
        )
      )}
    </li>
  );
}

/**
 * Date and notes, edited together.
 *
 * @param props - The workout, and `onDone` to leave editing.
 * @returns The fields.
 */
function WorkoutFields({ workout, onDone }: { workout: Workout; onDone: () => void }) {
  const [date, setDate] = useState(workout.date);
  const [notes, setNotes] = useState(workout.notes ?? "");
  const update = useUpdateWorkout();
  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-card p-3.5">
      <StackedLabel className="max-w-xs">
        Date
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </StackedLabel>
      <StackedLabel>
        Notes
        <Textarea value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} />
      </StackedLabel>
      {update.isError && <ErrorAlert>{errorMessage(update.error)}</ErrorAlert>}
      <div className="flex gap-2">
        <Button disabled={update.isPending} onClick={() => update.mutate({ id: workout.id, body: { date, notes: notes.trim() || null } }, { onSuccess: onDone })}>
          Save changes
        </Button>
        <Button variant="outline" onClick={onDone}>
          Done editing
        </Button>
      </div>
    </div>
  );
}

/**
 * One past workout with every set (use case 10): date, time and duration, sets and entries, each
 * entry's planned target and logged sets (drops as 12@140 > 10@120, superset rounds as A … · B …),
 * skipped and swapped entries labelled. Edit fixes sets, date and notes without touching any
 * target; Delete removes it after confirming.
 *
 * @param props - The workout's id, and `onDeleted`, called once it is gone.
 * @returns The workout.
 */
export function WorkoutDetail({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const workout = useWorkout(id);
  const del = useDeleteWorkout();
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [sharing, setSharing] = useState(false);
  if (workout.isError) return <LoadError message={errorMessage(workout.error)} onRetry={() => void workout.refetch()} />;
  if (!workout.data) return <LoadingSection label="workout" />;
  const w = workout.data;
  const sets = w.entries.reduce((n, e) => n + e.sets.length, 0);
  const done = w.entries.filter((e) => e.status === "done").length;
  const name = w.routine_name ?? "Empty workout";
  return (
    <article aria-labelledby={`w-${w.id}`} className="flex min-w-0 flex-col gap-4">
      <header className="flex flex-wrap items-start gap-3">
        {/* The basis makes the buttons wrap below the title when space is short. */}
        <div className="min-w-0 flex-[1_1_16rem]">
          <h2 id={`w-${w.id}`} className="m-0 font-heading text-2xl font-semibold">
            {name}
          </h2>
          <p className="m-0 text-sm text-muted-foreground tabular-nums">
            {[longDateLabel(w.date), timeLabel(w.started_at), durationLabel(w.started_at, w.finished_at)].filter(Boolean).join(" · ")}
          </p>
        </div>
        {!editing && (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setEditing(true)}>
              <Pencil aria-hidden /> Edit
            </Button>
            {w.finished_at && (
              <Button variant="outline" onClick={() => setSharing(true)}>
                Share…
              </Button>
            )}
            <Button variant="outline" className="text-destructive" onClick={() => setConfirm(true)}>
              <Trash2 aria-hidden /> Delete
            </Button>
          </div>
        )}
      </header>
      <dl aria-label="Totals" className="m-0 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {[
          ["Entries done", done],
          ["Sets", sets],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-col gap-1 rounded-xl border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="m-0 font-heading text-xl font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {w.notes && !editing && <p className="m-0 text-sm text-muted-foreground">{`Notes: ${w.notes}`}</p>}
      {editing && <WorkoutFields workout={w} onDone={() => setEditing(false)} />}
      <ol aria-label="Entries" className="m-0 flex list-none flex-col gap-2 p-0">
        {w.entries.map((e) => (
          <EntryBlock key={e.id} workout={w} entry={e} editing={editing} />
        ))}
      </ol>
      <ShareDialog kind="workout" id={w.id} open={sharing} onOpenChange={setSharing} />
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this workout?</AlertDialogTitle>
            <AlertDialogDescription>{`${name} on ${longDateLabel(w.date)} and its ${sets} sets are deleted. This can't be undone. Targets and routines don't change.`}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => del.mutate(w.id, { onSuccess: () => (toast("Workout deleted."), onDeleted()), onError: fail })}>
              Delete workout
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );
}
