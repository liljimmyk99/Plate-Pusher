import type { Exercise } from "@/api";
import type { LoadType } from "@/lib/weight";

export interface ExerciseValues {
  name: string;
  /** Equal muscle groups, in the order picked. */
  groups: string[];
  tracking: Exercise["variations"][number]["tracking"];
  load: LoadType;
  notes: string;
}

export const emptyExercise: ExerciseValues = {
  name: "",
  groups: [],
  tracking: "weight_reps",
  load: "weighted",
  notes: "",
};

/**
 * The variation a single-variation exercise is edited through, or null when it has several.
 * Archived ones don't count.
 *
 * @param e - The exercise.
 * @returns The variation, or null.
 */
export const onlyVariation = (e: Exercise) => {
  const live = e.variations.filter((v) => !v.archived);
  return live.length === 1 ? live[0] : null;
};

/**
 * The form's values for an existing exercise. With several variations, the variation's fields keep
 * their defaults, since the form hides them.
 *
 * @param e - The exercise.
 * @returns The values.
 */
export function valuesOf(e: Exercise): ExerciseValues {
  const v = onlyVariation(e);
  return {
    name: e.name,
    groups: e.muscle_group_ids,
    tracking: v?.tracking ?? "weight_reps",
    load: v?.load ?? "weighted",
    notes: v?.notes ?? "",
  };
}

/**
 * Why the form can't be saved yet, or null.
 *
 * @param v - The form's values.
 * @returns The problem, or null.
 */
export function exerciseProblem(v: ExerciseValues): string | null {
  if (!v.name.trim()) return "Name the exercise.";
  if (!v.groups.length) return "Pick at least one muscle group.";
  return null;
}

/**
 * The create body: tracking, load and notes go to the first (unnamed) variation.
 *
 * @param v - The form's values.
 * @returns The request body.
 */
export function exerciseBody(v: ExerciseValues) {
  return {
    name: v.name.trim(),
    muscle_group_ids: v.groups,
    first_variation: { tracking: v.tracking, load: v.load, notes: v.notes.trim() || undefined },
  };
}

/**
 * The exercise's update body: its name and groups.
 *
 * @param v - The form's values.
 * @returns The request body.
 */
export function exerciseUpdateBody(v: ExerciseValues) {
  return { name: v.name.trim(), muscle_group_ids: v.groups };
}

/**
 * The only variation's update body: just the fields that changed, so an unchanged tracking or load
 * never trips `tracking_locked` / `load_locked`. Null when nothing changed.
 *
 * @param before - The values the form opened with.
 * @param v - The values now.
 * @returns The request body, or null.
 */
export function variationUpdateBody(before: ExerciseValues, v: ExerciseValues) {
  const notes = v.notes.trim() || null;
  const body = {
    ...(v.tracking !== before.tracking && { tracking: v.tracking }),
    ...(v.load !== before.load && { load: v.load }),
    ...(notes !== (before.notes.trim() || null) && { notes }),
  };
  return Object.keys(body).length ? body : null;
}
