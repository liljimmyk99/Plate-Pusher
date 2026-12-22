import type { LoggedSet, Superset, Variant, Workout, WorkoutEntry } from "../api";

/**
 * Builds a pending workout entry with no sets. Like every fixture here it is generic (no real names
 * or history).
 * @param over - Its id, and any other fields to set.
 * @returns The entry.
 */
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

/**
 * Builds an entry for an isolated variant.
 * @param id - The entry's id.
 * @param v - The variant.
 * @param over - The fields to set.
 * @returns The entry.
 */
export const isoEntry = (id: string, v: Variant, over: Partial<WorkoutEntry> = {}) => entry({ id, variant: v, ...over });

/**
 * Builds an entry for a superset.
 * @param id - The entry's id.
 * @param s - The superset.
 * @param over - The fields to set.
 * @returns The entry.
 */
export const ssEntry = (id: string, s: Superset, over: Partial<WorkoutEntry> = {}) => entry({ id, superset: s, ...over });

let setSeq = 0;

/**
 * Builds a logged set with an id of its own.
 * @param variantId - The id of the variant it was done as.
 * @param segs - Each segment's weight (hundredths of a pound) and reps.
 * @param over - The fields to set.
 * @returns The set.
 */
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

/**
 * Builds a Push workout in progress, started a minute ago.
 * @param over - Its entries, and any other fields to set.
 * @returns The workout.
 */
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
