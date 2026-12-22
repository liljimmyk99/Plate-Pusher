import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ApiError, errorMessage, fieldErrors, libKey, unwrap, useLibMutation, useMuscleGroups, type Exercise } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
import { ExerciseFields } from "@/components/library/ExerciseFields";
import { emptyExercise, exerciseBody, exerciseProblem, type ExerciseValues } from "@/components/library/exerciseValues";
import { SchemeForm } from "@/components/library/SchemeForm";
import { draftToScheme, newDraft, type SchemeDraft } from "@/components/library/schemeDraft";
import { Button } from "@/components/ui/button";
import { variantLabel } from "@/lib/scheme";
import type { PickResult, PickTarget } from "./pick";

/**
 * New exercise from the picker: the exercise's fields plus its first scheme, created and added in
 * one step ("Create & add to routine"). If only the scheme fails, trying again keeps the exercise.
 *
 * @param props - The name to start with, what is being added to, `onPicked` and `onCancel`.
 * @returns The form.
 */
export function NewExerciseForm({
  initialName,
  target,
  onPicked,
  onCancel,
}: {
  initialName: string;
  target: PickTarget;
  onPicked: (r: PickResult) => void;
  onCancel: () => void;
}) {
  const groups = useMuscleGroups(true).data ?? [];
  const [value, setValue] = useState<ExerciseValues>({ ...emptyExercise, name: initialName });
  const [draft, setDraft] = useState<SchemeDraft>(newDraft);
  const [problem, setProblem] = useState<string | null>(null);
  const queryClient = useQueryClient();
  // The exercise a failed attempt left behind, and what it was created from.
  const made = useRef<{ body: string; exercise: Exercise } | null>(null);
  const create = useLibMutation(async (api): Promise<PickResult> => {
    // Check the scheme before creating anything (the variation id comes later).
    const check = draftToScheme(draft, "_", value);
    if (!check.scheme) throw new Error(check.problem);
    const body = exerciseBody(value);
    const key = JSON.stringify(body);
    if (made.current?.body !== key) {
      // Edited since: replace it. A failed delete is left to the create, which reports a taken name.
      if (made.current) await api.DELETE("/v1/exercises/{id}", { params: { path: { id: made.current.exercise.id } } }).catch(() => {});
      made.current = { body: key, exercise: await unwrap(api.POST("/v1/exercises", { body })) };
    }
    const ex = made.current.exercise;
    const variation = ex.variations[0];
    const scheme = { ...check.scheme, variation_id: variation.id };
    if (target === "superset") {
      const label = variantLabel({ ...scheme, reps: scheme.reps ?? null, to_failure: !!scheme.to_failure, steps: scheme.steps ?? [], target_weight: scheme.target_weight ?? null, target_seconds: scheme.target_seconds ?? null, tracking: variation.tracking, load: variation.load });
      return { kind: "scheme", scheme, displayName: variation.display_name, label };
    }
    return { kind: "variant", variant: await unwrap(api.POST("/v1/variants", { body: scheme })) };
  });
  const blocked = exerciseProblem(value);
  return (
    <form
      aria-label="New exercise"
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        setProblem(blocked);
        if (!blocked) {
          create.mutate(undefined, {
            onSuccess: onPicked,
            // The exercise may exist now: show it in the list behind Cancel.
            onError: () => void queryClient.invalidateQueries({ queryKey: libKey }),
          });
        }
      }}
    >
      <ExerciseFields value={value} onChange={setValue} groups={groups} errors={fieldErrors(create.error)} />
      <div className="flex flex-col gap-2">
        <span className="text-sm font-semibold">{`For this ${target}`}</span>
        <SchemeForm exercise={{ ...value, name: value.name }} value={draft} onChange={setDraft} />
      </div>
      {(problem || create.isError) && (
        <ErrorAlert>{problem ?? (create.error instanceof ApiError ? errorMessage(create.error) : (create.error as Error).message)}</ErrorAlert>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="h-12" disabled={create.isPending}>
          {`Create & add to ${target}`}
        </Button>
        <Button type="button" variant="ghost" className="h-12" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
