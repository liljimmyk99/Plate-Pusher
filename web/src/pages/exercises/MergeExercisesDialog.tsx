import { useState } from "react";
import { errorMessage, fieldErrors, unwrap, useLibMutation, useMuscleGroups, type Exercise } from "@/api";
import { FormField } from "@/components/FormField";
import { ErrorAlert } from "@/components/LoadError";
import { MuscleGroupPicker } from "@/components/library/MuscleGroupPicker";
import { MoveMenu, SortableList, SortableRow } from "@/components/sortable/Sortable";
import { inOrder, moveId } from "@/components/sortable/order";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { extraGroups, mergeRows } from "@/lib/merge";
import { toast } from "@/lib/toast";

/**
 * A count with its word: "1 exercise", "3 exercises".
 *
 * @param n - The count.
 * @param one - The word, in the singular.
 * @returns The text.
 */
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * Merge exercises (use case 19): name the new exercise, its muscle groups and every variation it
 * takes over; then a warning that it can't be undone before anything changes. Tracking, load and
 * notes stay on each variation, so the sources don't have to match.
 *
 * @param props - The exercises to merge, whether it is open, and `onMerged` with the new
 *   exercise.
 * @returns The dialog, or nothing while closed.
 */
export function MergeExercisesDialog({
  sources,
  open,
  onOpenChange,
  onMerged,
}: {
  sources: Exercise[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMerged: (e: Exercise) => void;
}) {
  return open && sources.length > 0 ? <MergeBody sources={sources} onClose={() => onOpenChange(false)} onMerged={onMerged} /> : null;
}

/**
 * The merge form and its confirmation, mounted only while open so they start fresh.
 *
 * @param props - The exercises to merge, `onClose`, and `onMerged` with the new exercise.
 * @returns The two dialogs.
 */
function MergeBody({ sources, onClose, onMerged }: { sources: Exercise[]; onClose: () => void; onMerged: (e: Exercise) => void }) {
  const groups = useMuscleGroups(true).data ?? [];
  const [step, setStep] = useState<"form" | "confirm">("form");
  const [name, setName] = useState(sources[0].name);
  const [groupIds, setGroupIds] = useState(sources[0].muscle_group_ids);
  const [rows, setRows] = useState(() => mergeRows(sources));
  const merge = useLibMutation((api) =>
    unwrap(
      api.POST("/v1/exercises/merge", {
        body: {
          name: name.trim(),
          muscle_group_ids: groupIds,
          sources: sources.map((e) => e.id),
          variations: rows.map((r) => ({
            variation_id: r.variationId,
            name: r.name.trim(),
          })),
        },
      }),
    ),
  );

  const names = rows.map((r) => r.name.trim().toLowerCase());
  const problem = !name.trim()
    ? "Name the new exercise."
    : groupIds.length === 0
      ? "Pick at least one muscle group."
      : names.some((n) => !n)
        ? "Name every variation."
        : new Set(names).size !== names.length
          ? "Variation names must be different."
          : null;
  /**
   * A muscle group's name.
   *
   * @param id - The group's id.
   * @returns The name, or an empty string until the groups load.
   */
  const groupName = (id: string) => groups.find((g) => g.id === id)?.name ?? "";
  const unnamed = sources.filter((e) => e.variations.length === 1 && e.variations[0].name === null);
  const extras = extraGroups(sources, groupIds);
  const errors = fieldErrors(merge.error);

  const rowIds = rows.map((r) => r.variationId);
  /**
   * Moves a variation to another's place.
   *
   * @param id - The variation's id.
   * @param overId - The id of the variation whose place it takes.
   */
  const move = (id: string, overId: string) => setRows(inOrder(rows, moveId(rowIds, id, overId), (r) => r.variationId));

  /** Merges the exercises and opens the result; a failure goes back to the form, which shows it. */
  function run() {
    merge.mutate(undefined, {
      onSuccess: (e) => {
        toast(`Merged into ${e.name}`);
        onClose();
        onMerged(e);
      },
      onError: () => setStep("form"),
    });
  }

  const sourceNames = sources.map((e) => e.name).join(", ");
  return (
    <>
      <Dialog open={step === "form"} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <form
            className="flex flex-col gap-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!problem) setStep("confirm");
            }}
          >
            <DialogHeader>
              <DialogTitle>{`Merge ${plural(sources.length, "exercise")}`}</DialogTitle>
              <DialogDescription>
                {`${sourceNames} become one new exercise. Each one's variations, targets, routines and history move over as variations of it.`}
              </DialogDescription>
            </DialogHeader>
            {merge.isError && <ErrorAlert>{errorMessage(merge.error)}</ErrorAlert>}
            <FormField label="New exercise name" error={errors.name}>
              {(c) => <Input {...c} value={name} maxLength={80} autoComplete="off" onChange={(e) => setName(e.target.value)} />}
            </FormField>
            <MuscleGroupPicker
              groups={groups}
              value={groupIds}
              onChange={setGroupIds}
            />
            <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
              <legend className="mb-1.5 p-0 text-sm font-semibold">Variations</legend>
              <SortableList ids={rowIds} onMove={move}>
                <ol className="m-0 flex list-none flex-col gap-2 p-0">
                  {rows.map((r, i) => {
                    const label = r.name || r.from || r.source;
                    return (
                      <SortableRow key={r.variationId} id={r.variationId} name={label} className="flex items-center gap-1 rounded-lg border bg-background py-2 pr-1">
                        {(handle) => (
                          <>
                            {handle}
                            <div className="flex min-w-0 flex-1 flex-col gap-1">
                              <Input
                                aria-label={`Name for ${r.from === null ? r.source : `${r.source} · ${r.from}`}`}
                                value={r.name}
                                maxLength={80}
                                autoComplete="off"
                                onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                              />
                              <span className="text-meta text-muted-foreground">{r.from === null ? `From ${r.source} (unnamed)` : `From ${r.source} · ${r.from}`}</span>
                            </div>
                            <MoveMenu name={label} ids={rowIds} id={r.variationId} onMove={move} />
                          </>
                        )}
                      </SortableRow>
                    );
                  })}
                </ol>
              </SortableList>
            </fieldset>
            <ul aria-label="What happens" className="m-0 flex list-none flex-col gap-1.5 rounded-lg border bg-background p-3 text-sm text-muted-foreground">
              {unnamed.map((e) => (
                <li key={e.id}>{`${e.name}'s only variation had no name, so it takes the exercise's name.`}</li>
              ))}
              <li>Tracking, load and notes stay on each variation, so the sources don't have to match.</li>
              {extras.map((x) => (
                <li key={x.source}>{`${x.source} also counted toward ${x.groups.map(groupName).join(", ")}. That's added to its variations as an extra, so past analytics don't change.`}</li>
              ))}
            </ul>
            <DialogFooter>
              {problem && <p className="m-0 mr-auto self-center text-meta text-muted-foreground">{problem}</p>}
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={Boolean(problem)}>
                Continue
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={step === "confirm"} onOpenChange={(o) => !o && !merge.isPending && setStep("form")}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{`Merge into ${name.trim()}?`}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="flex flex-col gap-3 text-left">
                <ul className="m-0 list-disc pl-5">
                  <li>{`${sourceNames} will be removed from your library.`}</li>
                  <li>{`${plural(rows.length, "variation")} move to ${name.trim()}, with their variants, targets, routines and history.`}</li>
                  <li>The old names are kept as aliases, so imports still match them.</li>
                </ul>
                <p className="m-0 font-semibold text-foreground">This can't be undone.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={merge.isPending}>Back</AlertDialogCancel>
            <Button variant="destructive" disabled={merge.isPending} onClick={run}>
              Merge exercises
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
