import type { Exercise } from "@/api";
import type { LoadType } from "@/lib/weight";
import type { GroupChoice } from "./MuscleGroupPicker";

export interface ExerciseValues {
  name: string;
  groups: GroupChoice;
  tracking: Exercise["tracking"];
  load: LoadType;
  notes: string;
}

export const emptyExercise: ExerciseValues = {
  name: "",
  groups: { primary: null, secondary: [] },
  tracking: "weight_reps",
  load: "weighted",
  notes: "",
};

export function valuesOf(e: Exercise): ExerciseValues {
  return {
    name: e.name,
    groups: { primary: e.primary_muscle_group_id, secondary: e.secondary_muscle_group_ids },
    tracking: e.tracking,
    load: e.load,
    notes: e.notes ?? "",
  };
}

/** Why the form can't be saved yet, or null. */
export function exerciseProblem(v: ExerciseValues): string | null {
  if (!v.name.trim()) return "Name the exercise.";
  if (!v.groups.primary) return "Pick at least one muscle group.";
  return null;
}

/** The request body fields shared by create and update. */
export function exerciseBody(v: ExerciseValues) {
  return {
    name: v.name.trim(),
    primary_muscle_group_id: v.groups.primary ?? "",
    secondary_muscle_group_ids: v.groups.secondary,
    tracking: v.tracking,
    load: v.load,
  };
}
