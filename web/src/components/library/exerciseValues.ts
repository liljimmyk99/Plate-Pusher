import type { Exercise } from "@/api";
import type { LoadType } from "@/lib/weight";
import type { GroupChoice } from "./MuscleGroupPicker";
import { exLoad, exNotes, exTracking, primaryGroup, secondaryGroups } from "@/lib/m7shim";

export interface ExerciseValues {
  name: string;
  groups: GroupChoice;
  tracking: Exercise["variations"][number]["tracking"];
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
    groups: { primary: primaryGroup(e), secondary: secondaryGroups(e) },
    tracking: exTracking(e),
    load: exLoad(e),
    notes: exNotes(e) ?? "",
  };
}

/** Why the form can't be saved yet, or null. */
export function exerciseProblem(v: ExerciseValues): string | null {
  if (!v.name.trim()) return "Name the exercise.";
  if (!v.groups.primary) return "Pick at least one muscle group.";
  return null;
}

const groupIds = (v: ExerciseValues) => [...(v.groups.primary ? [v.groups.primary] : []), ...v.groups.secondary];

/** The create body: the fields go to the first variation. */
export function exerciseBody(v: ExerciseValues) {
  return {
    name: v.name.trim(),
    muscle_group_ids: groupIds(v),
    first_variation: { tracking: v.tracking, load: v.load, notes: v.notes.trim() || undefined },
  };
}

/** The update body. shortcut: M7 shim, replaced by #228 (tracking, load and
 * notes are saved to the only variation; until then only notes are). */
export function exerciseUpdateBody(v: ExerciseValues) {
  return { name: v.name.trim(), muscle_group_ids: groupIds(v) };
}
