import type { LoggedSet, Variant, Workout, WorkoutEntry } from "../api";
import type { FakeRequest } from "./fakeApi";

type SetBody = { client_id?: string; variant_id?: string; round_number?: number; segments: { weight: number; reps?: number; seconds?: number ; to_failure?: boolean}[] };

/**
 * Creates a small in-memory server for the workout screen's routes: logs, deletes and expands sets
 * on a copy of `initial`, honouring client ids.
 * @param initial - The workout in progress.
 * @param variants - The variants that can be swapped in or added.
 * @returns The routes for `fakeApi`, and `state`: the workout as it is now, the target decisions
 *   made, and `failNext`, which makes the next set save answer 503 once.
 */
export function workoutServer(initial: Workout, variants: Variant[] = []) {
  const state = {
    workout: structuredClone(initial) as Workout,
    failNext: false,
    seq: 100,
    decisions: [] as { entry: string; decision: string }[],
  };
  /**
   * Finds an entry of the workout. It must exist.
   * @param id - The entry's id.
   * @returns The entry.
   */
  const findEntry = (id: string) => state.workout.entries.find((e) => e.id === id)!;
  /**
   * Adds a set to an entry, as the entry's own variant unless the body names one.
   * @param e - The entry to change.
   * @param body - The set as the client sent it.
   * @returns The new set.
   */
  const addSet = (e: WorkoutEntry, body: SetBody): LoggedSet => {
    const variantId = body.variant_id ?? e.variant!.id;
    const mine = e.sets.filter((s) => s.variant_id === variantId);
    const s: LoggedSet = {
      id: `ls${++state.seq}`,
      variant_id: variantId,
      set_number: body.round_number ?? mine.length + 1,
      round_number: e.superset ? (body.round_number ?? mine.length + 1) : null,
      client_id: body.client_id ?? null,
      segments: body.segments.map((g) => ({ weight: g.weight, reps: g.reps ?? null, seconds: g.seconds ?? null, to_failure: g.to_failure ?? false })),
    };
    e.sets.push(s);
    return s;
  };
  const routes = {
    /**
     * Gets the workout in progress.
     * @returns The workout, or null once it is finished.
     */
    "GET /v1/workouts/current": () => ({ workout: state.workout.finished_at ? null : state.workout }),
    /**
     * Gets the workout.
     * @returns The workout.
     */
    "GET /v1/workouts/:id": () => state.workout,
    /**
     * Logs a set. A client id already logged changes nothing.
     * @param req - The request.
     * @returns The entry, or a 503 once after `failNext`.
     */
    "POST /v1/workouts/:id/entries/:entry/sets": (req: FakeRequest) => {
      if (state.failNext) {
        state.failNext = false;
        return [503, { error: { code: "internal", message: "Something went wrong." } }];
      }
      const e = findEntry(req.params.entry);
      const body = req.body as SetBody;
      if (body.client_id && e.sets.some((s) => s.client_id === body.client_id)) return [200, e];
      addSet(e, body);
      return [201, e];
    },
    /**
     * Deletes a set.
     * @param req - The request.
     * @returns The entry.
     */
    "DELETE /v1/workouts/:id/entries/:entry/sets/:set": (req: FakeRequest) => {
      const e = findEntry(req.params.entry);
      e.sets = e.sets.filter((s) => s.id !== req.params.set);
      return e;
    },
    /**
     * Expands shorthand such as `3x10 @135` into sets. Nothing else is understood.
     * @param req - The request.
     * @returns The entry, or a 400 for other shorthand.
     */
    "POST /v1/workouts/:id/entries/:entry/sets/expand": (req: FakeRequest) => {
      const e = findEntry(req.params.entry);
      const text = (req.body as { shorthand: string }).shorthand;
      const m = /^(\d+)x(\d+) @(\d+)$/.exec(text);
      if (!m) return [400, { error: { code: "invalid_shorthand", message: "Can't read that shorthand: at position 1: expected a number." } }];
      for (let i = 0; i < Number(m[1]); i++) addSet(e, { segments: [{ weight: Number(m[3]) * 100, reps: Number(m[2]) }] });
      return [201, e];
    },
    /**
     * Skips an entry.
     * @param req - The request.
     * @returns The entry.
     */
    "POST /v1/workouts/:id/entries/:entry/skip": (req: FakeRequest) => Object.assign(findEntry(req.params.entry), { status: "skipped" }),
    /**
     * Brings a skipped entry back.
     * @param req - The request.
     * @returns The entry.
     */
    "POST /v1/workouts/:id/entries/:entry/unskip": (req: FakeRequest) => Object.assign(findEntry(req.params.entry), { status: "pending" }),
    /**
     * Sets an entry's notes.
     * @param req - The request.
     * @returns The entry.
     */
    "PATCH /v1/workouts/:id/entries/:entry": (req: FakeRequest) =>
      Object.assign(findEntry(req.params.entry), { notes: (req.body as { notes: string | null }).notes }),
    /**
     * Swaps an entry's variant, keeping the first planned one in `swapped_from`.
     * @param req - The request.
     * @returns The entry.
     */
    "POST /v1/workouts/:id/entries/:entry/swap": (req: FakeRequest) => {
      const e = findEntry(req.params.entry);
      const next = variants.find((v) => v.id === (req.body as { variant_id: string }).variant_id)!;
      return Object.assign(e, { swapped_from: e.swapped_from ?? e.variant, variant: next });
    },
    /**
     * Adds an entry that isn't in the routine.
     * @param req - The request.
     * @returns The workout.
     */
    "POST /v1/workouts/:id/entries": (req: FakeRequest) => {
      const body = req.body as { variant_id?: string };
      const v = variants.find((x) => x.id === body.variant_id) ?? null;
      const n = state.workout.entries.length + 1;
      state.workout.entries.push({
        id: `added${n}`, position: n, status: "pending", ad_hoc: true, variant: v, superset: null, swapped_from: null,
        notes: null, sets: [], last_sets: [], target_prompts: [], target_decision: null,
      });
      return [201, state.workout];
    },
    /**
     * Puts the entries in a new order.
     * @param req - The request.
     * @returns The workout.
     */
    "PUT /v1/workouts/:id/entries/order": (req: FakeRequest) => {
      const ids = (req.body as { ids: string[] }).ids;
      state.workout.entries = ids.map((id, i) => ({ ...findEntry(id), position: i + 1 }));
      return state.workout;
    },
    /**
     * Answers an entry's target prompts. Update clears them.
     * @param req - The request.
     * @returns The entry.
     */
    "POST /v1/workouts/:id/entries/:entry/target-decision": (req: FakeRequest) => {
      const e = findEntry(req.params.entry);
      const decision = (req.body as { decision: "update" | "keep" }).decision;
      state.decisions.push({ entry: e.id, decision });
      return Object.assign(e, { target_decision: decision, target_prompts: decision === "update" ? [] : e.target_prompts });
    },
    /**
     * Discards the workout.
     * @returns Nothing, sent as a 204.
     */
    "DELETE /v1/workouts/:id": () => {
      state.workout.finished_at = "discarded";
      return undefined;
    },
    /**
     * Finishes the workout.
     * @returns The finish summary, with fixed totals and the prompts still unanswered.
     */
    "POST /v1/workouts/:id/finish": () => {
      state.workout.finished_at = new Date().toISOString();
      const open = state.workout.entries.filter((e) => e.target_prompts.length > 0 && !e.target_decision);
      return { workout: state.workout, totals: { entries_done: 1, entries_skipped: 0, sets: 1, reps: 10, volume: 0 }, unanswered_prompts: open, new_prs: [] };
    },
  };
  return { state, routes };
}
