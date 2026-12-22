import { useMemo, useState } from "react";
import type { Schemas } from "@/api";
import { Link, useNavigate, useParams } from "react-router";
import {
  ApiError,
  errorMessage,
  fieldErrors,
  useCommitImport,
  useDeleteImport,
  useExercises,
  useImportReview,
  useImportRowsBusy,
  useMuscleGroups,
  useRoutineGroups,
  useRoutines,
  type ImportExercise,
  type ImportName,
  type ImportReview,
} from "@/api";
import { MuscleGroupPicker } from "@/components/library/MuscleGroupPicker";
import { ErrorAlert, LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { localToday, thisYearDate } from "@/lib/dates";
import { toast } from "@/lib/toast";
import { Page } from "../Page";
import { Switch } from "@/components/ui/switch";
import { GroupSelect } from "../routines/GroupSelect";
import { buildCommit, pendingNames, previewCounts, unnamedVariations, workoutsOf, type Choice, type Choices } from "./choices";
import { ImportSteps } from "./ImportSteps";
import { RowsSection } from "./review/RowsSection";
import { UndoImportDialog } from "./UndoImportDialog";
import { StackedLabel } from "@/components/FormField";

type ImportVariation = Schemas["ImportVariation"];

const WARNINGS: Record<ImportName["warnings"][number], string> = {
  tracking_mismatch: "These rows are timed but the exercise isn't (or the reverse), so they will be skipped.",
  assist_mismatch: "These rows say assist, but this exercise isn't an assisted one.",
  bodyweight_mismatch: "These rows say BW, but this exercise isn't a bodyweight one.",
};

/**
 * Import, steps 2 and 3: review a parsed file and import it, or see what an import did.
 *
 * @returns The page.
 */
export function ImportReviewPage() {
  const { id } = useParams();
  const review = useImportReview(id);
  if (review.isPending) {
    return (
      <Page title="Review import">
        <LoadingSection label="import" />
      </Page>
    );
  }
  if (review.isError) {
    return (
      <Page title="Review import">
        <LoadError message={errorMessage(review.error)} onRetry={() => void review.refetch()} />
        <Button asChild variant="outline" className="self-start">
          <Link to="/import">Back to Import</Link>
        </Button>
      </Page>
    );
  }
  return review.data.import.status === "review" ? <ReviewForm key={review.data.import.id} review={review.data} /> : <ImportResult review={review.data} />;
}

/**
 * The review itself: the counts, the questions to answer, the rows, and Import. The answers live
 * here until Import sends them.
 *
 * @param props - The import's review.
 * @returns The page.
 */
function ReviewForm({ review }: { review: ImportReview }) {
  const navigate = useNavigate();
  const commit = useCommitImport(review.import.id);
  const cancel = useDeleteImport();
  const rowsBusy = useImportRowsBusy(review.import.id);
  const [choices, setChoices] = useState<Choices>({});
  // Pasted text with a title like "Push 3/12" prefills the date (this year) and routine.
  const [date, setDate] = useState(() => (review.date_hint && thisYearDate(review.date_hint)) || localToday());
  const [routine, setRoutine] = useState(review.routine_hint ?? "");
  const [saveOn, setSaveOn] = useState(false);
  const [saveName, setSaveName] = useState<string | null>(null); // null until typed: follows the file's routine name
  const [saveGroup, setSaveGroup] = useState<string | null>(null);
  const [saveFrom, setSaveFrom] = useState<string | null>(null); // the chosen workout's key; null: the first
  const routineGroups = useRoutineGroups();
  const routines = useRoutines();
  const workouts = useMemo(() => workoutsOf(review), [review]);
  const fromIndex = workouts.findIndex((w) => workoutKey(w) === saveFrom);
  // A change to the rows can remove the chosen workout; go back to the first.
  if (saveFrom !== null && fromIndex < 0) setSaveFrom(null);
  const suggestedName = review.needs_date ? routine : (workouts[0]?.routine ?? "");
  const routineName = (saveName ?? suggestedName).trim();
  const routineExists = saveOn && routineName !== "" && (routines.data ?? []).some((r) => r.name.toLowerCase() === routineName.toLowerCase());

  const counts = useMemo(() => previewCounts(review), [review]);
  const pending = pendingNames(review.names, choices);
  const similarPending = pending.filter((n) => n.kind === "similar").length;
  const dateOk = !review.needs_date || /^\d{4}-\d{2}-\d{2}$/.test(date);
  const routineOk = !saveOn || routineName !== "";
  const unnamed = unnamedVariations(review.names, choices);
  const canImport = pending.length === 0 && unnamed.length === 0 && dateOk && routineOk && counts.workouts > 0 && !commit.isPending && !rowsBusy;

  /**
   * Answers one name.
   *
   * @param name - The name in the file.
   * @param c - The answer.
   */
  const set = (name: string, c: Choice) => setChoices((all) => ({ ...all, [name]: c }));
  const similar = review.names.filter((n) => n.kind === "similar");
  const created = review.names.filter((n) => n.kind === "new");
  const matched = review.names.filter((n) => n.kind === "exact" || n.kind === "alias");
  const errors = fieldErrors(commit.error);

  /** Imports the file with the answers given, then shows what it did. */
  function submit() {
    const save = saveOn
      ? { name: routineName, groupId: saveGroup, from: workouts.length > 1 ? workouts[Math.max(fromIndex, 0)] : undefined }
      : undefined;
    commit.mutate(buildCommit(review, choices, { date, routine }, save), {
      onSuccess: (sum) => {
        toast(`Imported ${sum.workouts} workout${sum.workouts === 1 ? "" : "s"}`);
        navigate(`/import/${review.import.id}`);
      },
    });
  }

  const blockedReason = !dateOk
    ? "Choose the workout's date."
    : !routineOk
      ? "Name the routine, or turn off Save as a routine too."
    : counts.workouts === 0
      ? `There is nothing to import: every row is ${counts.skipped > 0 ? "skipped or a problem" : "a problem"}.`
      : pending.length > 0
        ? similarPending > 0
          ? `${similarPending} similar name${similarPending === 1 ? "" : "s"} still to decide${pending.length > similarPending ? `, and ${pending.length - similarPending} new exercise${pending.length - similarPending === 1 ? "" : "s"} to set up` : ""}.`
          : `${pending.length} new exercise${pending.length === 1 ? "" : "s"} still to set up.`
        : unnamed.length > 0
          ? `Name the new variation for ${unnamed.map((n) => n.name).join(", ")}${unnamed.some((n) => choices[n.name]?.namesExisting) ? ", and the variation it already has" : ""}.`
          : "";

  return (
    <Page title="Review import" eyebrow={review.import.file_name}>
      <ImportSteps step="review" />
      <SectionCard title="What this file will add">
        <ul className="m-0 flex list-none flex-wrap gap-x-6 gap-y-1 p-0" aria-label="Import summary">
          <li>{`${counts.workouts} workout${counts.workouts === 1 ? "" : "s"}`}</li>
          <li>{`${counts.sets} sets`}</li>
          <li>{`${counts.similar} similar name${counts.similar === 1 ? "" : "s"}`}</li>
          <li>{`${counts.created} new exercise${counts.created === 1 ? "" : "s"}`}</li>
          <li>{`${counts.problems} problem row${counts.problems === 1 ? "" : "s"}`}</li>
          {counts.skipped > 0 && <li>{`${counts.skipped} skipped row${counts.skipped === 1 ? "" : "s"}`}</li>}
        </ul>
      </SectionCard>

      {review.needs_date && (
        <SectionCard
          title="When was this workout?"
          description={
            review.date_hint
              ? "The title's date has no year, so check it. All of it is logged as one workout."
              : "The file has no Date column, so all of it is logged as one workout."
          }
        >
          <div className="flex flex-wrap gap-4">
            <StackedLabel>
              Date
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-invalid={!dateOk || errors.date ? true : undefined} className="w-48" />
            </StackedLabel>
            <StackedLabel>
              Routine (optional)
              <Input value={routine} maxLength={80} onChange={(e) => setRoutine(e.target.value)} placeholder="e.g. Pull" className="w-64" />
            </StackedLabel>
          </div>
        </SectionCard>
      )}

      <SectionCard
        title="Save as a routine too"
        description="Besides logging the workout, keep its exercises as a routine you can start again. The targets stay on the exercises; the routine only lists them."
        action={<Switch checked={saveOn} onCheckedChange={setSaveOn} aria-label="Save as a routine too" />}
      >
        {saveOn ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-4">
              <StackedLabel>
                Routine name
                <Input
                  value={saveName ?? suggestedName}
                  maxLength={80}
                  onChange={(e) => setSaveName(e.target.value)}
                  placeholder="e.g. Pull day"
                  className="w-64"
                  aria-invalid={routineName === "" ? true : undefined}
                />
              </StackedLabel>
              <GroupSelect groups={routineGroups.data ?? []} value={saveGroup} onChange={setSaveGroup} />
              {workouts.length > 1 && (
                <StackedLabel>
                  Build it from
                  <Select value={workoutKey(workouts[Math.max(fromIndex, 0)])} onValueChange={setSaveFrom}>
                    <SelectTrigger aria-label="Build the routine from" className="w-64">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {workouts.map((w) => (
                        <SelectItem key={workoutKey(w)} value={workoutKey(w)}>
                          {w.routine ? `${w.date} · ${w.routine}` : w.date}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </StackedLabel>
              )}
            </div>
            {routineExists ? (
              <p className="m-0 text-meta text-muted-foreground">
                {`You already have a routine called ${routineName}. Nothing will be created or changed; the imported workouts will be linked to it.`}
              </p>
            ) : (
              <p className="m-0 text-meta text-muted-foreground">
                Undoing this import also removes the routine.
              </p>
            )}
          </div>
        ) : (
          <p className="m-0 text-meta text-muted-foreground">Off: the file is only logged as workouts</p>
        )}
      </SectionCard>

      {similar.length > 0 && (
        <SectionCard
          title="Similar names · same exercise?"
          description={`${similarPending === 0 ? "All answered." : `${similarPending} still to decide.`} "Same exercise" remembers the name, so later imports match it on their own.`}
        >
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {similar.map((n) => (
              <li key={n.name} aria-label={n.name} className="rounded-lg border bg-background p-3">
                <SimilarChoice name={n} choice={choices[n.name]} onChange={(c) => set(n.name, c)} />
              </li>
            ))}
          </ul>
        </SectionCard>
      )}

      {created.length > 0 && (
        <SectionCard title="New exercises" description="Not in your library yet. Pick its muscle groups to create each one, or match it to an exercise you already have.">
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {created.map((n) => (
              <li key={n.name} aria-label={n.name} className="rounded-lg border bg-background p-3">
                <NewChoice name={n} choice={choices[n.name]} onChange={(c) => set(n.name, c)} />
              </li>
            ))}
          </ul>
        </SectionCard>
      )}

      {matched.length > 0 && (
        <SectionCard title="Matched exercises" description="Found in your library by name or saved alias">
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {matched.map((n) => (
              <li key={n.name} aria-label={n.name} className="flex flex-wrap items-center gap-3 rounded-lg border bg-background px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{n.name}</span>
                  {n.exercise && n.exercise.name.toLowerCase() !== n.name.toLowerCase() && (
                    <span className="text-muted-foreground">{` → ${n.exercise.name}`}</span>
                  )}
                  <Warnings name={n} />
                </span>
                {n.exercise && (
                  <VariationSelect
                    exercise={n.exercise}
                    choice={choices[n.name]}
                    onChange={(v) => set(n.name, { ...choices[n.name], ...v })}
                    name={n.name}
                  />
                )}
              </li>
            ))}
          </ul>
        </SectionCard>
      )}

      <RowsSection review={review} />

      {commit.isError && (
        <ErrorAlert>
          {commit.error instanceof ApiError && commit.error.code === "import_decisions_pending"
            ? "Some names still need an answer. Answer them above and try again."
            : errorMessage(commit.error)}
        </ErrorAlert>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={submit} disabled={!canImport} aria-describedby={blockedReason ? "import-blocked" : undefined}>
          {`Import ${counts.workouts} workout${counts.workouts === 1 ? "" : "s"}`}
        </Button>
        <Button
          variant="ghost"
          disabled={cancel.isPending}
          onClick={() => cancel.mutate(review.import.id, { onSuccess: () => navigate("/import") })}
        >
          Cancel
        </Button>
        {blockedReason && (
          <p id="import-blocked" className="m-0 text-meta text-muted-foreground">
            {blockedReason}
          </p>
        )}
      </div>
    </Page>
  );
}

/**
 * What will go wrong with a name's rows on the exercise it is matched to.
 *
 * @param props - The name.
 * @returns The warnings, or nothing.
 */
export function Warnings({ name }: { name: ImportName }) {
  if (name.warnings.length === 0) return null;
  return (
    <>
      {name.warnings.map((w) => (
        <span key={w} className="mt-1 block text-meta text-danger-alert-foreground">
          {WARNINGS[w]}
        </span>
      ))}
    </>
  );
}

/**
 * Identifies a workout in the file.
 *
 * @param w - The workout's date and routine.
 * @returns The key.
 */
const workoutKey = (w: { date: string; routine: string }) => `${w.date}|${w.routine}`;

const NEW_VARIATION = "__new__";

/**
 * A variation as review lists it: its own name, or the exercise's when it has none.
 *
 * @param v - The variation.
 * @returns The text.
 */
const variationText = (v: ImportVariation) => v.shown_variation_name ?? v.display_name;

/**
 * The variation a similar candidate picks, when its exercise has several to choose from.
 *
 * @param e - The exercise.
 * @returns The variation's id, or undefined when there is no choice to make.
 */
const pickedVariation = (e: ImportExercise) => (e.variations.length > 1 ? e.variation?.id : undefined);

/**
 * The variation a mapped name is logged under: one of the exercise's variations, or "New
 * variation…", which names one to create with the import (and names the exercise's only variation
 * too when it has no name yet).
 *
 * @param props - The exercise, the answer so far, `onChange` with the variation's part of it, and
 *   the name in the file.
 * @returns The picker, and the fields for the names it needs.
 */
function VariationSelect({
  exercise,
  choice,
  onChange,
  name,
}: {
  exercise: Pick<ImportExercise, "name" | "variations"> & { variation?: ImportExercise["variation"] };
  choice: Choice | undefined;
  onChange: (v: Pick<Choice, "variationId" | "variationName" | "namesExisting" | "existingVariationName">) => void;
  name: string;
}) {
  const options = exercise.variations.filter((v) => !v.archived);
  const creating = choice?.variationName !== undefined;
  const value = creating ? NEW_VARIATION : (choice?.variationId ?? exercise.variation?.id ?? options[0]?.id ?? NEW_VARIATION);
  const unnamed = exercise.variations.some((v) => v.name === null);
  return (
    <>
      <Select
        value={value}
        onValueChange={(v) =>
          onChange(
            v === NEW_VARIATION
              ? { variationId: undefined, variationName: "", namesExisting: unnamed || undefined, existingVariationName: unnamed ? "" : undefined }
              : { variationId: v, variationName: undefined, namesExisting: undefined, existingVariationName: undefined },
          )
        }
      >
        <SelectTrigger aria-label={`Variation for ${name}`} className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((v) => (
            <SelectItem key={v.id} value={v.id}>
              {variationText(v)}
            </SelectItem>
          ))}
          {options.length > 0 && <SelectSeparator />}
          <SelectItem value={NEW_VARIATION}>New variation…</SelectItem>
        </SelectContent>
      </Select>
      {creating && (
        <Input
          aria-label={`New variation name for ${name}`}
          placeholder="e.g. Neutral grip"
          maxLength={80}
          autoFocus
          className="w-48"
          value={choice?.variationName ?? ""}
          onChange={(e) => onChange({ ...choice, variationId: undefined, variationName: e.target.value })}
        />
      )}
      {creating && choice?.namesExisting && (
        <Input
          aria-label={`Name for ${exercise.name}'s current variation`}
          placeholder={`${exercise.name}'s current way, e.g. Dumbbell`}
          maxLength={80}
          className="w-56"
          value={choice.existingVariationName ?? ""}
          onChange={(e) => onChange({ ...choice, existingVariationName: e.target.value })}
        />
      )}
    </>
  );
}

/**
 * A new exercise's muscle groups: one or more, all equal.
 *
 * @param props - The picked ids and `onChange`.
 * @returns The picker.
 */
function GroupsPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const groups = useMuscleGroups();
  return (
    <MuscleGroupPicker
      groups={groups.data ?? []}
      value={value}
      onChange={onChange}
    />
  );
}

/**
 * A similar name: "in file ≈ existing", answered Same exercise or Different.
 *
 * @param props - The name, the answer so far and `onChange`; `hideVariation` where the variation
 *   is asked elsewhere.
 * @returns The question.
 */
export function SimilarChoice({ name, choice, onChange, hideVariation }: { name: ImportName; choice: Choice | undefined; onChange: (c: Choice) => void; hideVariation?: boolean }) {
  const picked = name.similar.find((e) => e.id === choice?.exerciseId) ?? name.similar[0];
  /**
   * A candidate as the question shows it, with its variation when that is part of the match.
   *
   * @param e - The candidate.
   * @returns Its name.
   */
  const label = (e: ImportExercise) => (e.variation && e.variations.length > 1 ? e.variation.display_name : e.name);
  /**
   * Answers "Same exercise".
   *
   * @param e - The candidate it is the same as.
   */
  const same = (e: ImportExercise) => onChange({ action: "same", exerciseId: e.id, variationId: pickedVariation(e) });
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0">
        <span className="font-semibold">{name.name}</span>
        <span className="text-muted-foreground">{" ≈ "}</span>
        <span className="font-semibold">{name.similar.map(label).join(" or ")}</span>
        <span className="text-meta text-muted-foreground">{` · ${name.rows} row${name.rows === 1 ? "" : "s"}`}</span>
      </p>
      <div role="group" aria-label={`Is ${name.name} the same exercise?`} className="flex flex-wrap items-center gap-2">
        <Button variant={choice?.action === "same" ? "default" : "outline"} aria-pressed={choice?.action === "same"} onClick={() => same(picked)}>
          Same exercise
        </Button>
        <Button
          variant={choice?.action === "new" ? "default" : "outline"}
          aria-pressed={choice?.action === "new"}
          onClick={() => onChange({ action: "new", muscleGroupIds: choice?.muscleGroupIds })}
        >
          Different
        </Button>
        {choice?.action === "same" && name.similar.length > 1 && (
          <Select value={picked.id} onValueChange={(id) => same(name.similar.find((e) => e.id === id)!)}>
            <SelectTrigger aria-label={`Which exercise is ${name.name}?`} className="w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {name.similar.map((e) => (
                <SelectItem key={e.id} value={e.id}>
                  {label(e)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {choice?.action === "same" && !hideVariation && <VariationSelect exercise={picked} choice={choice} onChange={(v) => onChange({ ...choice, ...v })} name={name.name} />}
      </div>
      {choice?.action === "new" && <GroupsPicker value={choice.muscleGroupIds ?? []} onChange={(muscleGroupIds) => onChange({ action: "new", muscleGroupIds })} />}
      {choice?.action === "same" && <Warnings name={{ ...name, warnings: warningsFor(name, picked.id) }} />}
    </div>
  );
}

/**
 * The server computes warnings for the first candidate only; others show none.
 *
 * @param name - The name.
 * @param exerciseId - The candidate picked.
 * @returns The warnings that apply to it.
 */
function warningsFor(name: ImportName, exerciseId: string): ImportName["warnings"] {
  return name.similar[0]?.id === exerciseId ? name.warnings : [];
}

/**
 * A name with no match: create it (muscle groups) or map it to an existing exercise.
 *
 * @param props - The name, the answer so far and `onChange`; `hideVariation` where the variation
 *   is asked elsewhere.
 * @returns The question.
 */
export function NewChoice({ name, choice, onChange, hideVariation }: { name: ImportName; choice: Choice | undefined; onChange: (c: Choice) => void; hideVariation?: boolean }) {
  const exercises = useExercises();
  const mapped = exercises.data?.find((e) => e.id === choice?.exerciseId);
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0">
        <span className="font-semibold">{name.name}</span>
        <span className="text-meta text-muted-foreground">{` · ${name.rows} row${name.rows === 1 ? "" : "s"}${name.load === "assisted" ? " · assisted" : name.load === "bodyweight" ? " · bodyweight" : ""}${name.tracking === "duration" ? " · timed" : ""}`}</span>
      </p>
      <GroupsPicker
        value={choice?.action === "new" ? (choice.muscleGroupIds ?? []) : []}
        onChange={(muscleGroupIds) => onChange({ action: "new", muscleGroupIds })}
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-meta text-muted-foreground">or</span>
        <Select
          value={choice?.action === "same" ? choice.exerciseId : ""}
          onValueChange={(exerciseId) => onChange({ action: "same", exerciseId })}
        >
          <SelectTrigger aria-label={`Match ${name.name} to an existing exercise`} className="w-64">
            <SelectValue placeholder="Match existing…" />
          </SelectTrigger>
          <SelectContent>
            {(exercises.data ?? []).map((e) => (
              <SelectItem key={e.id} value={e.id}>
                {e.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {choice?.action === "same" && mapped && !hideVariation && (
          <VariationSelect
            exercise={mapped}
            choice={choice}
            onChange={(v) => onChange({ ...choice, ...v })}
            name={name.name}
          />
        )}
      </div>
    </div>
  );
}

/**
 * An import that is no longer in review: what it did, with Undo.
 *
 * @param props - The import's review, for its counts.
 * @returns The page.
 */
function ImportResult({ review }: { review: ImportReview }) {
  const [undoing, setUndoing] = useState(false);
  const i = review.import;
  const done = i.status === "imported";
  return (
    <Page title={done ? "Import done" : "Import undone"} eyebrow={i.file_name}>
      <ImportSteps step="import" />
      <SectionCard title={done ? "Added to your log" : "Removed from your log"}>
        {done ? (
          <ul className="m-0 flex list-none flex-wrap gap-x-6 gap-y-1 p-0" aria-label="Import result">
            <li>{`${i.workouts} workout${i.workouts === 1 ? "" : "s"}`}</li>
            <li>{`${i.entries} entries`}</li>
            <li>{`${i.sets} sets`}</li>
            <li>{`${i.exercises_created} new exercise${i.exercises_created === 1 ? "" : "s"}`}</li>
            <li>{`${i.aliases_created} alias${i.aliases_created === 1 ? "" : "es"} saved`}</li>
            {i.routines_created > 0 && <li>{`${i.routines_created} routine saved`}</li>}
            <li>{`${i.problem_rows} row${i.problem_rows === 1 ? "" : "s"} skipped`}</li>
            {i.skipped_rows > 0 && <li>{`${i.skipped_rows} row${i.skipped_rows === 1 ? "" : "s"} you left out`}</li>}
          </ul>
        ) : (
          <p className="m-0 text-muted-foreground">Everything this import added was removed.</p>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          {done && (
            <>
              <Button asChild>
                <Link to="/history">See your history</Link>
              </Button>
              <Button variant="outline" onClick={() => setUndoing(true)}>
                Undo import
              </Button>
            </>
          )}
          <Button asChild variant="ghost">
            <Link to="/import">Back to Import</Link>
          </Button>
        </div>
        {undoing && <UndoImportDialog importId={i.id} fileName={i.file_name} open onClose={() => setUndoing(false)} />}
      </SectionCard>
    </Page>
  );
}
