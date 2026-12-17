import { useState } from "react";
import { errorMessage, fieldErrors, unwrap, useLibMutation, useMuscleGroups, type Exercise } from "@/api";
import { ExerciseFields } from "@/components/library/ExerciseFields";
import { emptyExercise, exerciseBody, exerciseProblem, exerciseUpdateBody, valuesOf, type ExerciseValues } from "@/components/library/exerciseValues";
import { ErrorAlert } from "@/components/LoadError";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** New exercise (no `exercise`) or Edit exercise. Calls `onSaved` with the result. */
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

function ExerciseDialogBody({ exercise, onDone }: { exercise?: Exercise; onDone: (e: Exercise) => void }) {
  const groups = useMuscleGroups(true).data ?? [];
  const [value, setValue] = useState<ExerciseValues>(() => (exercise ? valuesOf(exercise) : emptyExercise));
  const save = useLibMutation(async (api, v: ExerciseValues) => {
    if (exercise) {
      // shortcut: M7 shim, replaced by #228 (the only variation's notes, edited here).
      await unwrap(api.PATCH("/v1/variations/{id}", { params: { path: { id: exercise.variations[0].id } }, body: { notes: v.notes.trim() || null } }));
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
          {exercise ? "Changes apply to every variant. Logged sets never change." : "It starts with one variation, Standard, which you can rename."}
        </DialogDescription>
      </DialogHeader>
      {save.isError && <ErrorAlert>{errorMessage(save.error)}</ErrorAlert>}
      <ExerciseFields
        value={value}
        onChange={setValue}
        groups={groups}
        errors={fieldErrors(save.error)}
        trackingLocked={Boolean(exercise && exercise.variant_count > 0)}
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
