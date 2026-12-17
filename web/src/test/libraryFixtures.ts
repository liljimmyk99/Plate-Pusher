import type { Exercise, ExercisePageData, MuscleGroup, Routine, RoutineGroup, Schemas, Superset, Variant, Variation } from "../api";

type ImportVariation = Schemas["ImportVariation"];
type ImportExercise = Schemas["ImportExercise"];

/** Generic fixtures for library screens (no real names or history). */
export const groups: MuscleGroup[] = ["Legs", "Chest", "Back", "Shoulders", "Arms", "Cardio"].map((name, i) => ({
  id: `g${i + 1}`,
  name,
  sort_order: i + 1,
  deprecated: false,
  exercise_count: 0,
}));
export const gid = (name: string) => groups.find((g) => g.name === name)!.id;

type VariationInput = Partial<Variation> & { id: string; name: string | null };

/**
 * An exercise. `tracking` and `load` set its variations' fields, `notes` the
 * first variation's (where the M7 shim reads the old exercise notes), and
 * `muscle_group_ids` defaults to Arms. A variation named "Standard" is the
 * hidden one in name fields, as the server's M7 shim does.
 */
export function exercise(
  over: Omit<Partial<Exercise>, "variations"> & { name: string; variations?: VariationInput[] } & Partial<Pick<Variation, "tracking" | "load" | "notes">>,
): Exercise {
  const { tracking = "weight_reps", load = "weighted", notes = null, variations, ...rest } = over;
  const id = over.id ?? `e-${over.name.toLowerCase().replace(/\W+/g, "-")}`;
  const groups = over.muscle_group_ids ?? [gid("Arms")];
  const vs = (variations ?? [{ id: `${id}-std`, name: "Standard" }]).map(
    (v, i): Variation => ({
      exercise_id: id,
      sort_order: i + 1,
      archived: false,
      tracking,
      load,
      notes,
      extra_muscle_group_ids: [],
      effective_muscle_group_ids: groups,
      exercise_name: over.name,
      display_name: !v.name || v.name === "Standard" ? over.name : `${over.name} · ${v.name}`,
      shown_variation_name: !v.name || v.name === "Standard" ? null : v.name,
      ...v,
      ...(i === 0 && notes !== null ? { notes } : {}),
    }),
  );
  return {
    id,
    archived: false,
    muscle_group_ids: groups,
    variant_count: 0,
    last_done: null,
    created_at: "2026-11-01T00:00:00.000Z",
    ...rest,
    variations: vs,
  };
}

export function variant(e: Exercise, over: Partial<Variant> = {}): Variant {
  const variation = e.variations.find((v) => v.id === over.variation_id) ?? e.variations[0];
  return {
    id: over.id ?? `v-${Math.random().toString(36).slice(2, 8)}`,
    exercise_id: e.id,
    exercise_name: e.name,
    display_name: variation.display_name,
    shown_variation_name: variation.shown_variation_name,
    tracking: variation.tracking,
    load: variation.load,
    variation_id: variation.id,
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

type LegacyOverview = Omit<ExercisePageData["overview"], "this_week"> & {
  e1rm_series: ExercisePageData["variations"][number]["e1rm_series"];
  prs: ExercisePageData["variations"][number]["prs"];
};

/** An exercise page from the variants and the whole exercise's est. 1RM and PRs (put on its first variation). */
export function exercisePage(p: Omit<ExercisePageData, "overview" | "variations"> & { variants: Variant[]; overview: LegacyOverview }): ExercisePageData {
  const { e1rm_series, prs, ...overview } = p.overview;
  return {
    exercise: p.exercise,
    supersets: p.supersets,
    variant_stats: p.variant_stats,
    overview: { ...overview, this_week: overview.weekly.at(-1) ?? { week_start: "2026-11-16", sets: 0, reps: 0, volume: 0 } },
    variations: p.exercise.variations.map((v, i) => {
      const variants = p.variants.filter((x) => x.variation_id === v.id);
      return {
        variation: v,
        variant_count: variants.length,
        last_done: overview.last_done,
        e1rm_series: i === 0 ? e1rm_series : [],
        best_e1rm: i === 0 && e1rm_series.length ? Math.max(...e1rm_series.map((x) => x.e1rm)) : null,
        prs: i === 0 ? prs : [],
        variants,
      };
    }),
  };
}

/** An import review's view of an exercise and its variations. */
export function importVariation(e: Pick<Exercise, "name">, v: { id: string; name: string | null; archived?: boolean }): ImportVariation {
  const hidden = !v.name || v.name === "Standard";
  return {
    id: v.id,
    name: v.name,
    archived: v.archived ?? false,
    display_name: hidden ? e.name : `${e.name} · ${v.name}`,
    exercise_name: e.name,
    shown_variation_name: hidden ? null : v.name,
    tracking: "weight_reps",
    load: "weighted",
  };
}

export function importRef(e: Exercise): ImportExercise {
  const variations = e.variations.map((v) => importVariation(e, v));
  return { id: e.id, name: e.name, archived: false, variation: variations.length === 1 ? variations[0] : null, variations };
}
