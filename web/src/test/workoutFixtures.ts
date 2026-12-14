import type { LoggedSet, Superset, Variant, Workout, WorkoutEntry } from "../api";

/** Generic workout fixtures (no real names or history). */
export function entry(over: Partial<WorkoutEntry> & { id: string }): WorkoutEntry {
  return {
    position: 1,
    status: "pending",
    ad_hoc: false,
    variant: null,
    superset: null,
    swapped_from: null,
    notes: null,
    sets: [],
    last_sets: [],
    target_prompts: [],
    target_decision: null,
    ...over,
  };
}

export const isoEntry = (id: string, v: Variant, over: Partial<WorkoutEntry> = {}) => entry({ id, variant: v, ...over });
export const ssEntry = (id: string, s: Superset, over: Partial<WorkoutEntry> = {}) => entry({ id, superset: s, ...over });

let setSeq = 0;
export function loggedSet(variantId: string, segs: [number, number][], over: Partial<LoggedSet> = {}): LoggedSet {
  return {
    id: `s${++setSeq}`,
    variant_id: variantId,
    set_number: 1,
    round_number: null,
    client_id: null,
    segments: segs.map(([weight, reps]) => ({ weight, reps, seconds: null, to_failure: false })),
    ...over,
  };
}

export function workout(over: Partial<Workout> & { entries: WorkoutEntry[] }): Workout {
  return {
    id: "w1",
    routine_id: "r1",
    routine_name: "Push",
    date: "2026-11-28",
    started_at: new Date(Date.now() - 60_000).toISOString(),
    finished_at: null,
    notes: null,
    ...over,
  };
}
