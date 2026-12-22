import { useState } from "react";
import { errorMessage, fieldErrors, unwrap, useLibMutation, useMuscleGroups, type Exercise } from "@/api";
import { ExerciseFields } from "@/components/library/ExerciseFields";
import {
  emptyExercise,
  exerciseBody,
  exerciseProblem,
  exerciseUpdateBody,
  onlyVariation,
  valuesOf,
  variationUpdateBody,
  type ExerciseValues,
} from "@/components/library/exerciseValues";
import { ErrorAlert } from "@/components/LoadError";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * New exercise (no `exercise`) or Edit exercise. Calls `onSaved` with the result.
 *
 * @param props - Whether it is open, the exercise to edit, if any, and `onSaved`.
 * @returns The dialog.
 */
export function ExerciseDialog({
  open,
  onOpenChange,
  exercise,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  exercise?: Exercise;
  onSaved?: (e: Exercise) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        {open && <ExerciseDialogBody exercise={exercise} onDone={(e) => (onSaved?.(e), onOpenChange(false))} />}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The dialog's form, mounted only while it is open so it starts fresh.
 *
 * @param props - The exercise to edit, if any, and `onDone` with the saved one.
 * @returns The form.
 */
function ExerciseDialogBody({ exercise, onDone }: { exercise?: Exercise; onDone: (e: Exercise) => void }) {
  const groups = useMuscleGroups(true).data ?? [];
  const [initial] = useState<ExerciseValues>(() => (exercise ? valuesOf(exercise) : emptyExercise));
  const [value, setValue] = useState(initial);
  // A single-variation exercise is edited as one thing: its variation's fields sit on this form.
  const only = exercise ? onlyVariation(exercise) : null;
  const save = useLibMutation(async (api, v: ExerciseValues) => {
    if (exercise) {
      const body = only && variationUpdateBody(initial, v);
      if (only && body) await unwrap(api.PATCH("/v1/variations/{id}", { params: { path: { id: only.id } }, body }));
      return unwrap(api.PATCH("/v1/exercises/{id}", { params: { path: { id: exercise.id } }, body: exerciseUpdateBody(v) }));
    }
    return unwrap(api.POST("/v1/exercises", { body: exerciseBody(v) }));
  });
  const problem = exerciseProblem(value);
  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem) save.mutate(value, { onSuccess: onDone });
      }}
    >
      <DialogHeader>
        <DialogTitle>{exercise ? "Edit exercise" : "New exercise"}</DialogTitle>
        <DialogDescription>
          {exercise
            ? "Changes apply to every variant. Logged sets never change."
            : "Tracking, load and notes are saved on its only variation, which stays unnamed until you add a second."}
        </DialogDescription>
      </DialogHeader>
      {save.isError && <ErrorAlert>{errorMessage(save.error)}</ErrorAlert>}
      <ExerciseFields
        value={value}
        onChange={setValue}
        groups={groups}
        errors={fieldErrors(save.error)}
        trackingLocked={Boolean(exercise && exercise.variant_count > 0)}
        withVariation={!exercise || only !== null}
      />
      <DialogFooter>
        {problem && <p className="m-0 mr-auto self-center text-meta text-muted-foreground">{problem}</p>}
        <Button type="submit" disabled={Boolean(problem) || save.isPending}>
          {exercise ? "Save changes" : "Create exercise"}
        </Button>
      </DialogFooter>
    </form>
  );
}
