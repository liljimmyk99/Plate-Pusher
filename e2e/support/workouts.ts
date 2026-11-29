/**
 * Arranging workouts through the API (e2e/AGENTS.md: arrange through the API
 * where the UI isn't what's being tested). Weights in hundredths of a pound.
 */
import type { Api } from "./stack";

export type Seg = { weight: number; reps?: number; seconds?: number };

/** The browser's local calendar date, as the web app would send it. */
export async function browserToday(page: { evaluate: <T>(fn: () => T) => Promise<T> }): Promise<string> {
  return page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
}

export async function startWorkout(api: Api, date: string, routineId?: string) {
  return api.json<any>("POST", "/v1/workouts", { routine_id: routineId, date });
}

export async function logSet(api: Api, workoutId: string, entryId: string, segments: Seg[], extra: Record<string, unknown> = {}) {
  return api.json<any>("POST", `/v1/workouts/${workoutId}/entries/${entryId}/sets`, { segments, ...extra });
}

export async function finishWorkout(api: Api, workoutId: string) {
  return api.json<any>("POST", `/v1/workouts/${workoutId}/finish`);
}

/** Starts, logs one set per entry as planned (first segment only), and finishes. */
export async function quickWorkout(api: Api, date: string, routineId?: string) {
  const w = await startWorkout(api, date, routineId);
  for (const e of w.entries) {
    if (e.variant) await logSet(api, w.id, e.id, [{ weight: e.variant.target_weight ?? 0, reps: e.variant.reps ?? 1 }]);
  }
  return finishWorkout(api, w.id);
}
