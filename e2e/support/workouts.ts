/**
 * Arranging workouts through the API (e2e/AGENTS.md: arrange through the API
 * where the UI isn't what's being tested). Weights in hundredths of a pound.
 */
import type { Api } from "./stack";

export type Seg = { weight: number; reps?: number; seconds?: number };

/**
 * Finds the browser's local calendar date, as the web app would send it.
 * @param page - The page to ask.
 * @returns The date as YYYY-MM-DD.
 */
export async function browserToday(page: { evaluate: <T>(fn: () => T) => Promise<T> }): Promise<string> {
  return page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
}

/**
 * Starts a workout.
 * @param api - The user's API client.
 * @param date - The workout's date, YYYY-MM-DD.
 * @param routineId - The routine to start; left out for an empty workout.
 * @returns The workout with its entries.
 */
export async function startWorkout(api: Api, date: string, routineId?: string) {
  return api.json<any>("POST", "/v1/workouts", { routine_id: routineId, date });
}

/**
 * Logs one set on an entry.
 * @param api - The user's API client.
 * @param workoutId - The workout's id.
 * @param entryId - The entry's id.
 * @param segments - The set's segments.
 * @param extra - Other request fields, such as a superset's variant and round.
 * @returns The updated entry.
 */
export async function logSet(api: Api, workoutId: string, entryId: string, segments: Seg[], extra: Record<string, unknown> = {}) {
  return api.json<any>("POST", `/v1/workouts/${workoutId}/entries/${entryId}/sets`, { segments, ...extra });
}

/**
 * Finishes a workout.
 * @param api - The user's API client.
 * @param workoutId - The workout's id.
 * @returns The finish summary.
 */
export async function finishWorkout(api: Api, workoutId: string) {
  return api.json<any>("POST", `/v1/workouts/${workoutId}/finish`);
}

/**
 * Starts a workout, logs one set per entry as planned (first segment only; supersets are left out),
 * and finishes it.
 * @param api - The user's API client.
 * @param date - The workout's date, YYYY-MM-DD.
 * @param routineId - The routine to start; left out for an empty workout.
 * @returns The finish summary.
 */
export async function quickWorkout(api: Api, date: string, routineId?: string) {
  const w = await startWorkout(api, date, routineId);
  for (const e of w.entries) {
    if (e.variant) await logSet(api, w.id, e.id, [{ weight: e.variant.target_weight ?? 0, reps: e.variant.reps ?? 1 }]);
  }
  return finishWorkout(api, w.id);
}

/**
 * Finds the calendar date some days after (or before) another.
 * @param date - The date to start from, YYYY-MM-DD.
 * @param n - The days to add; negative goes back.
 * @returns The date as YYYY-MM-DD.
 */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Finds the Monday on or before a date (weeks run Monday to Sunday).
 * @param date - The date, YYYY-MM-DD.
 * @returns The Monday as YYYY-MM-DD.
 */
export function mondayOf(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((dow + 6) % 7));
}

/**
 * Starts a routine, logs the given sets for each entry in order (an empty list leaves the entry to
 * be skipped) and finishes it.
 * @param api - The user's API client.
 * @param date - The workout's date, YYYY-MM-DD.
 * @param routineId - The routine to start.
 * @param setsPerEntry - For each entry, its sets, each a list of segments.
 * @returns The finish summary.
 */
export async function loggedWorkout(api: Api, date: string, routineId: string, setsPerEntry: Seg[][][]) {
  const w = await startWorkout(api, date, routineId);
  for (const [i, sets] of setsPerEntry.entries()) {
    for (const segs of sets) await logSet(api, w.id, w.entries[i].id, segs);
  }
  return finishWorkout(api, w.id);
}

/**
 * Builds one set of reps.
 * @param lb - The weight in pounds.
 * @param n - The reps.
 * @returns The set's one segment, with its weight in hundredths of a pound.
 */
export const reps = (lb: number, n: number): Seg[] => [{ weight: Math.round(lb * 100), reps: n }];
