import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  ApiError,
  errorMessage,
  fieldErrors,
  useCommitImport,
  useDeleteImport,
  useExercises,
  useImportReview,
  useMuscleGroups,
  useRoutineGroups,
  useRoutines,
  type ImportName,
  type ImportReview,
} from "@/api";
import { ErrorAlert, LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { describeMember } from "@/lib/importText";
import { localToday, thisYearDate } from "@/lib/dates";
import { toast } from "@/lib/toast";
import { Page } from "../Page";
import { Switch } from "@/components/ui/switch";
import { GroupSelect } from "../routines/GroupSelect";
import { buildCommit, pendingNames, previewCounts, unnamedVariations, workoutsOf, type Choice, type Choices } from "./choices";
import { ImportSteps } from "./ImportSteps";
import { RowEditor } from "./RowEditor";
import { UndoImportDialog } from "./UndoImportDialog";

const WARNINGS: Record<ImportName["warnings"][number], string> = {
  tracking_mismatch: "These rows are timed but the exercise isn't (or the reverse), so they will be skipped.",
  assist_mismatch: "These rows say assist, but this exercise isn't an assisted one.",
  bodyweight_mismatch: "These rows say BW, but this exercise isn't a bodyweight one.",
};

/** Import, steps 2 and 3: review a parsed file and import it, or see what an import did. */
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

function ReviewForm({ review }: { review: ImportReview }) {
  const navigate = useNavigate();
  const commit = useCommitImport(review.import.id);
  const cancel = useDeleteImport();
  const [choices, setChoices] = useState<Choices>({});
  // Pasted text with a title like "Push 3/12" prefills the date (this year) and routine.
  const [date, setDate] = useState(() => (review.date_hint && thisYearDate(review.date_hint)) || localToday());
  const [routine, setRoutine] = useState(review.routine_hint ?? "");
  const [saveOn, setSaveOn] = useState(false);
  const [saveName, setSaveName] = useState<string | null>(null); // null until typed: follows the file's routine name
  const [saveGroup, setSaveGroup] = useState<string | null>(null);
  const [saveFrom, setSaveFrom] = useState(0);
  const [editing, setEditing] = useState<number | null>(null); // the line being fixed or changed
  const routineGroups = useRoutineGroups();
  const routines = useRoutines();
  const workouts = useMemo(() => workoutsOf(review), [review]);
  const suggestedName = review.needs_date ? routine : (workouts[0]?.routine ?? "");
  const routineName = (saveName ?? suggestedName).trim();
  const routineExists = saveOn && routineName !== "" && (routines.data ?? []).some((r) => r.name.toLowerCase() === routineName.toLowerCase());

  const counts = useMemo(() => previewCounts(review), [review]);
  const pending = pendingNames(review.names, choices);
  const similarPending = pending.filter((n) => n.kind === "similar").length;
  const dateOk = !review.needs_date || /^\d{4}-\d{2}-\d{2}$/.test(date);
  const routineOk = !saveOn || routineName !== "";
  const unnamed = unnamedVariations(review.names, choices);
  const canImport = pending.length === 0 && unnamed.length === 0 && dateOk && routineOk && counts.workouts > 0 && !commit.isPending;

  const set = (name: string, c: Choice) => setChoices((all) => ({ ...all, [name]: c }));
  const similar = review.names.filter((n) => n.kind === "similar");
  const created = review.names.filter((n) => n.kind === "new");
  const matched = review.names.filter((n) => n.kind === "exact" || n.kind === "alias");
  const okRows = review.rows.filter((r) => r.status === "ok");
  const problemRows = review.rows.filter((r) => r.status === "problem");
  const errors = fieldErrors(commit.error);

  function submit() {
    const save = saveOn
      ? { name: routineName, groupId: saveGroup, from: workouts.length > 1 ? workouts[saveFrom] : undefined }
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
      ? "There is nothing to import: every row is a problem."
      : pending.length > 0
        ? similarPending > 0
          ? `${similarPending} similar name${similarPending === 1 ? "" : "s"} still to decide${pending.length > similarPending ? `, and ${pending.length - similarPending} new exercise${pending.length - similarPending === 1 ? "" : "s"} to set up` : ""}.`
          : `${pending.length} new exercise${pending.length === 1 ? "" : "s"} still to set up.`
        : unnamed.length > 0
          ? `Name the new variation for ${unnamed.map((n) => n.name).join(", ")}.`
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
            <label className="flex flex-col gap-1.5 text-sm font-semibold">
              Date
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-invalid={!dateOk || errors.date ? true : undefined} className="w-48" />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-semibold">
              Routine (optional)
              <Input value={routine} maxLength={80} onChange={(e) => setRoutine(e.target.value)} placeholder="e.g. Pull" className="w-64" />
            </label>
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
              <label className="flex flex-col gap-1.5 text-sm font-semibold">
                Routine name
                <Input
                  value={saveName ?? suggestedName}
                  maxLength={80}
                  onChange={(e) => setSaveName(e.target.value)}
                  placeholder="e.g. Pull day"
                  className="w-64"
                  aria-invalid={routineName === "" ? true : undefined}
                />
              </label>
              <GroupSelect groups={routineGroups.data ?? []} value={saveGroup} onChange={setSaveGroup} />
              {workouts.length > 1 && (
                <label className="flex flex-col gap-1.5 text-sm font-semibold">
                  Build it from
                  <Select value={String(saveFrom)} onValueChange={(v) => setSaveFrom(Number(v))}>
                    <SelectTrigger aria-label="Build the routine from" className="w-64">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {workouts.map((w, i) => (
                        <SelectItem key={`${w.date}-${w.routine}`} value={String(i)}>
                          {w.routine ? `${w.date} · ${w.routine}` : w.date}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
              )}
            </div>
            {routineExists ? (
              <p className="m-0 text-[13px] text-muted-foreground">
                {`You already have a routine called ${routineName}. Nothing will be created or changed; the imported workouts will be linked to it.`}
              </p>
            ) : (
              <p className="m-0 text-[13px] text-muted-foreground">
                Undoing this import also removes the routine.
              </p>
            )}
          </div>
        ) : (
          <p className="m-0 text-[13px] text-muted-foreground">Off: the file is only logged as workouts.</p>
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
        <SectionCard title="New exercises" description="Not in your library yet. Pick a muscle group to create each one, or match it to an exercise you already have.">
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
        <SectionCard title="Matched exercises" description="Found in your library by name or saved alias.">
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

      {problemRows.length > 0 && (
        <SectionCard title="Problem rows" description="These rows can't be read and will be skipped unless you fix them. Fix types the row again here; your file isn't changed.">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Line</TableHead>
                <TableHead>As it appears</TableHead>
                <TableHead>Problem</TableHead>
                <TableHead>
                  <span className="sr-only">Fix</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {problemRows.map((r) =>
                editing === r.line ? (
                  <TableRow key={r.line}>
                    <TableCell colSpan={4} className="whitespace-normal">
                      <RowEditor importId={review.import.id} row={r} needsDate={review.needs_date} onClose={() => setEditing(null)} />
                    </TableCell>
                  </TableRow>
                ) : (
                  <TableRow key={r.line}>
                    <TableCell>{r.line}</TableCell>
                    <TableCell className="font-mono text-[13px] whitespace-pre-wrap">{r.raw}</TableCell>
                    <TableCell className="whitespace-normal">{r.problem}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" aria-label={`Fix line ${r.line}`} onClick={() => setEditing(r.line)}>
                        Fix
                      </Button>
                    </TableCell>
                  </TableRow>
                ),
              )}
            </TableBody>
          </Table>
        </SectionCard>
      )}

      <SectionCard title="Parsed rows" description="Each row as it was read, next to the line in your file. Edit a row if it was read wrong." flush>
        <Table aria-label="Parsed rows">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Your file</TableHead>
              <TableHead>Read as</TableHead>
              <TableHead className="pr-5">
                <span className="sr-only">Edit</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {okRows.map((r) =>
              editing === r.line ? (
                <TableRow key={r.line}>
                  <TableCell colSpan={3} className="px-5 whitespace-normal">
                    <RowEditor importId={review.import.id} row={r} needsDate={review.needs_date} onClose={() => setEditing(null)} />
                  </TableCell>
                </TableRow>
              ) : (
                <TableRow key={r.line}>
                  <TableCell className="pl-5 font-mono text-[13px] whitespace-pre-wrap">{r.raw}</TableCell>
                  <TableCell>
                    <ul className="m-0 flex list-none flex-col gap-1 p-0">
                      {r.members.map((m, i) => (
                        <li key={i}>
                          <span className="font-medium">{m.name}</span>
                          {" · "}
                          {describeMember(m)}
                          {m.style === "drop" && (
                            <>
                              {" "}
                              <Badge variant="drop">Drop set</Badge>
                            </>
                          )}
                          {m.notes.length > 0 && <span className="text-muted-foreground">{` · ${m.notes.join("; ")}`}</span>}
                        </li>
                      ))}
                      {(r.members.length > 1 || r.edited) && (
                        <li className="flex gap-1.5">
                          {r.members.length > 1 && <Badge variant="superset">Superset</Badge>}
                          {r.edited && <Badge variant="outline">Edited</Badge>}
                        </li>
                      )}
                      {r.date && <li className="text-[13px] text-muted-foreground">{r.date + (r.routine ? ` · ${r.routine}` : "")}</li>}
                    </ul>
                  </TableCell>
                  <TableCell className="pr-5 text-right">
                    <Button variant="ghost" size="sm" aria-label={`Edit line ${r.line}`} onClick={() => setEditing(r.line)}>
                      Edit
                    </Button>
                  </TableCell>
                </TableRow>
              ),
            )}
          </TableBody>
        </Table>
      </SectionCard>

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
          <p id="import-blocked" className="m-0 text-[13px] text-muted-foreground">
            {blockedReason}
          </p>
        )}
      </div>
    </Page>
  );
}

function Warnings({ name }: { name: ImportName }) {
  if (name.warnings.length === 0) return null;
  return (
    <>
      {name.warnings.map((w) => (
        <span key={w} className="mt-1 block text-[13px] text-danger-alert-foreground">
          {WARNINGS[w]}
        </span>
      ))}
    </>
  );
}

const NEW_VARIATION = "__new__";

/**
 * The variation a mapped name is logged under: one of the exercise's variations,
 * or "New variation…", which names one to create with the import.
 */
function VariationSelect({
  exercise,
  choice,
  onChange,
  name,
}: {
  exercise: { variations: ImportName["similar"][number]["variations"] };
  choice: Choice | undefined;
  onChange: (v: Pick<Choice, "variationId" | "variationName">) => void;
  name: string;
}) {
  const options = exercise.variations.filter((v) => !v.archived);
  const creating = choice?.variationName !== undefined;
  const value = creating ? NEW_VARIATION : (choice?.variationId ?? options[0]?.id ?? NEW_VARIATION);
  return (
    <>
      <Select
        value={value}
        onValueChange={(v) =>
          onChange(v === NEW_VARIATION ? { variationId: undefined, variationName: "" } : { variationId: v, variationName: undefined })
        }
      >
        <SelectTrigger aria-label={`Variation for ${name}`} className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((v) => (
            <SelectItem key={v.id} value={v.id}>
              {v.name}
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
          onChange={(e) => onChange({ variationId: undefined, variationName: e.target.value })}
        />
      )}
    </>
  );
}

function MuscleGroupSelect({ name, value, onChange }: { name: string; value: string | undefined; onChange: (id: string) => void }) {
  const groups = useMuscleGroups();
  return (
    <Select value={value ?? ""} onValueChange={onChange}>
      <SelectTrigger aria-label={`Muscle group for ${name}`} className="w-52">
        <SelectValue placeholder="Muscle group…" />
      </SelectTrigger>
      <SelectContent>
        {(groups.data ?? []).map((g) => (
          <SelectItem key={g.id} value={g.id}>
            {g.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A similar name: "in file ≈ existing", answered Same exercise or Different. */
function SimilarChoice({ name, choice, onChange }: { name: ImportName; choice: Choice | undefined; onChange: (c: Choice) => void }) {
  const picked = name.similar.find((e) => e.id === choice?.exerciseId) ?? name.similar[0];
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0">
        <span className="font-semibold">{name.name}</span>
        <span className="text-muted-foreground">{" ≈ "}</span>
        <span className="font-semibold">{name.similar.map((e) => e.name).join(" or ")}</span>
        <span className="text-[13px] text-muted-foreground">{` · ${name.rows} row${name.rows === 1 ? "" : "s"}`}</span>
      </p>
      <div role="group" aria-label={`Is ${name.name} the same exercise?`} className="flex flex-wrap items-center gap-2">
        <Button
          variant={choice?.action === "same" ? "default" : "outline"}
          aria-pressed={choice?.action === "same"}
          onClick={() => onChange({ action: "same", exerciseId: picked.id })}
        >
          Same exercise
        </Button>
        <Button
          variant={choice?.action === "new" ? "default" : "outline"}
          aria-pressed={choice?.action === "new"}
          onClick={() => onChange({ action: "new", muscleGroupId: choice?.muscleGroupId })}
        >
          Different
        </Button>
        {choice?.action === "same" && name.similar.length > 1 && (
          <Select value={picked.id} onValueChange={(exerciseId) => onChange({ action: "same", exerciseId })}>
            <SelectTrigger aria-label={`Which exercise is ${name.name}?`} className="w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {name.similar.map((e) => (
                <SelectItem key={e.id} value={e.id}>
                  {e.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {choice?.action === "same" && <VariationSelect exercise={picked} choice={choice} onChange={(v) => onChange({ ...choice, ...v })} name={name.name} />}
        {choice?.action === "new" && (
          <MuscleGroupSelect name={name.name} value={choice.muscleGroupId} onChange={(muscleGroupId) => onChange({ action: "new", muscleGroupId })} />
        )}
      </div>
      {choice?.action === "same" && <Warnings name={{ ...name, warnings: warningsFor(name, picked.id) }} />}
    </div>
  );
}

/** The server computes warnings for the first candidate only; others show none. */
function warningsFor(name: ImportName, exerciseId: string): ImportName["warnings"] {
  return name.similar[0]?.id === exerciseId ? name.warnings : [];
}

/** A name with no match: create it (muscle group) or map it to an existing exercise. */
function NewChoice({ name, choice, onChange }: { name: ImportName; choice: Choice | undefined; onChange: (c: Choice) => void }) {
  const exercises = useExercises();
  const mapped = exercises.data?.find((e) => e.id === choice?.exerciseId);
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0">
        <span className="font-semibold">{name.name}</span>
        <span className="text-[13px] text-muted-foreground">{` · ${name.rows} row${name.rows === 1 ? "" : "s"}${name.load === "assisted" ? " · assisted" : name.load === "bodyweight" ? " · bodyweight" : ""}${name.tracking === "duration" ? " · timed" : ""}`}</span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <MuscleGroupSelect
          name={name.name}
          value={choice?.action === "new" ? choice.muscleGroupId : undefined}
          onChange={(muscleGroupId) => onChange({ action: "new", muscleGroupId })}
        />
        <span className="text-[13px] text-muted-foreground">or</span>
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
        {choice?.action === "same" && mapped && (
          <VariationSelect exercise={mapped} choice={choice} onChange={(v) => onChange({ ...choice, ...v })} name={name.name} />
        )}
      </div>
    </div>
  );
}

/** An import that is no longer in review: what it did, with Undo. */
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
