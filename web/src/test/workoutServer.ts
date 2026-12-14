import type { LoggedSet, Variant, Workout, WorkoutEntry } from "../api";
import type { FakeRequest } from "./fakeApi";

type SetBody = { client_id?: string; variant_id?: string; round_number?: number; segments: { weight: number; reps?: number; seconds?: number ; to_failure?: boolean}[] };

/**
 * A small in-memory server for the workout screen's routes: logs, deletes
 * and expands sets on a copy of `initial`, honouring client ids. `failNext`
 * makes the next set save answer 503 once.
 */
export function workoutServer(initial: Workout, variants: Variant[] = []) {
  const state = {
    workout: structuredClone(initial) as Workout,
    failNext: false,
    seq: 100,
    decisions: [] as { entry: string; decision: string }[],
  };
  const findEntry = (id: string) => state.workout.entries.find((e) => e.id === id)!;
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
    "GET /v1/workouts/current": () => ({ workout: state.workout.finished_at ? null : state.workout }),
    "GET /v1/workouts/:id": () => state.workout,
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
    "DELETE /v1/workouts/:id/entries/:entry/sets/:set": (req: FakeRequest) => {
      const e = findEntry(req.params.entry);
      e.sets = e.sets.filter((s) => s.id !== req.params.set);
      return e;
    },
    "POST /v1/workouts/:id/entries/:entry/sets/expand": (req: FakeRequest) => {
      const e = findEntry(req.params.entry);
      const text = (req.body as { shorthand: string }).shorthand;
      const m = /^(\d+)x(\d+) @(\d+)$/.exec(text);
      if (!m) return [400, { error: { code: "invalid_shorthand", message: "Can't read that shorthand: at position 1: expected a number." } }];
      for (let i = 0; i < Number(m[1]); i++) addSet(e, { segments: [{ weight: Number(m[3]) * 100, reps: Number(m[2]) }] });
      return [201, e];
    },
    "POST /v1/workouts/:id/entries/:entry/skip": (req: FakeRequest) => Object.assign(findEntry(req.params.entry), { status: "skipped" }),
    "POST /v1/workouts/:id/entries/:entry/unskip": (req: FakeRequest) => Object.assign(findEntry(req.params.entry), { status: "pending" }),
    "PATCH /v1/workouts/:id/entries/:entry": (req: FakeRequest) =>
      Object.assign(findEntry(req.params.entry), { notes: (req.body as { notes: string | null }).notes }),
    "POST /v1/workouts/:id/entries/:entry/swap": (req: FakeRequest) => {
      const e = findEntry(req.params.entry);
      const next = variants.find((v) => v.id === (req.body as { variant_id: string }).variant_id)!;
      return Object.assign(e, { swapped_from: e.swapped_from ?? e.variant, variant: next });
    },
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
    "PUT /v1/workouts/:id/entries/order": (req: FakeRequest) => {
      const ids = (req.body as { ids: string[] }).ids;
      state.workout.entries = ids.map((id, i) => ({ ...findEntry(id), position: i + 1 }));
      return state.workout;
    },
    "POST /v1/workouts/:id/entries/:entry/target-decision": (req: FakeRequest) => {
      const e = findEntry(req.params.entry);
      const decision = (req.body as { decision: "update" | "keep" }).decision;
      state.decisions.push({ entry: e.id, decision });
      return Object.assign(e, { target_decision: decision, target_prompts: decision === "update" ? [] : e.target_prompts });
    },
    "DELETE /v1/workouts/:id": () => {
      state.workout.finished_at = "discarded";
      return undefined;
    },
    "POST /v1/workouts/:id/finish": () => {
      state.workout.finished_at = new Date().toISOString();
      const open = state.workout.entries.filter((e) => e.target_prompts.length > 0 && !e.target_decision);
      return { workout: state.workout, totals: { entries_done: 1, entries_skipped: 0, sets: 1, reps: 10, volume: 0 }, unanswered_prompts: open, new_prs: [] };
    },
  };
  return { state, routes };
}
