import type { Exercise, MuscleGroup, Routine, RoutineGroup, Superset, Variant } from "../api";

/** Generic fixtures for library screens (no real names or history). */
export const groups: MuscleGroup[] = ["Legs", "Chest", "Back", "Shoulders", "Arms", "Cardio"].map((name, i) => ({
  id: `g${i + 1}`,
  name,
  sort_order: i + 1,
  deprecated: false,
  exercise_count: 0,
}));
export const gid = (name: string) => groups.find((g) => g.name === name)!.id;

export function exercise(over: Partial<Exercise> & { name: string }): Exercise {
  const id = over.id ?? `e-${over.name.toLowerCase().replace(/\W+/g, "-")}`;
  return {
    id,
    tracking: "weight_reps",
    load: "weighted",
    notes: null,
    archived: false,
    primary_muscle_group_id: gid("Arms"),
    secondary_muscle_group_ids: [],
    variations: [{ id: `${id}-std`, exercise_id: id, name: "Standard", sort_order: 1, archived: false, notes: null, muscle_groups: null }],
    variant_count: 0,
    last_done: null,
    created_at: "2026-11-01T00:00:00.000Z",
    ...over,
  };
}

export function variant(e: Exercise, over: Partial<Variant> = {}): Variant {
  const variation = e.variations.find((v) => v.id === over.variation_id) ?? e.variations[0];
  return {
    id: over.id ?? `v-${Math.random().toString(36).slice(2, 8)}`,
    exercise_id: e.id,
    exercise_name: e.name,
    tracking: e.tracking,
    load: e.load,
    variation_id: variation.id,
    variation_name: variation.name,
    superset_id: null,
    style: "straight",
    sets: 3,
    reps: 10,
    to_failure: false,
    steps: [],
    target_weight: 5000,
    target_seconds: null,
    scheme_key: "3x10",
    archived: false,
    used_by: [],
    last_done: null,
    ...over,
  };
}

export function superset(id: string, members: Variant[], over: Partial<Superset> = {}): Superset {
  return {
    id,
    name: null,
    archived: false,
    members: members.map((v, i) => ({ position: i + 1, variant: { ...v, superset_id: id } })),
    used_by: [],
    created_at: "2026-11-01T00:00:00.000Z",
    ...over,
  };
}

export function routine(over: Partial<Routine> & { id: string; name: string }): Routine {
  return {
    group_id: null,
    sort_order: 1,
    notes: null,
    item_count: 1,
    last_done: null,
    created_at: "2026-11-01T00:00:00.000Z",
    updated_at: "2026-11-02T00:00:00.000Z",
    suggested: false,
    ...over,
  };
}

export const routineGroup = (id: string, name: string, sort_order = 1): RoutineGroup => ({ id, name, sort_order });
