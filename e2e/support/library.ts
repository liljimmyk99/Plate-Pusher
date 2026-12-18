/**
 * Arranging library data through the API, for specs where the UI isn't what
 * is being tested (e2e/AGENTS.md). Generic names only.
 */
import type { Api } from "./stack";

export type Scheme =
  | { style: "straight"; sets: number; reps: number; target_weight: number }
  | { style: "straight"; sets: number; target_seconds: number }
  | { style: "drop"; sets: number; steps: { reps: number; target_weight: number }[] };

/** The user's muscle groups by name. */
export async function groupIds(api: Api): Promise<Record<string, string>> {
  const { items } = await api.json<{ items: { id: string; name: string }[] }>("GET", "/v1/muscle-groups?include_deprecated=true");
  return Object.fromEntries(items.map((g) => [g.name, g.id]));
}

export type FirstVariation = { tracking?: "weight_reps" | "duration"; load?: "weighted" | "bodyweight" | "assisted"; notes?: string; extras?: string[] };

/** An exercise in one or more muscle groups (by name), with its unnamed first variation. */
export async function makeExercise(api: Api, name: string, groups: string | string[] = "Arms", first: FirstVariation = {}) {
  const g = await groupIds(api);
  const { extras = [], ...fields } = first;
  return api.json<any>("POST", "/v1/exercises", {
    name,
    muscle_group_ids: [groups].flat().map((n) => g[n]),
    first_variation: { tracking: "weight_reps", load: "weighted", ...fields, extra_muscle_group_ids: extras.map((n) => g[n]) },
  });
}

/** Adds a variation; `existing` names the unnamed first one when there is one. */
export async function makeVariation(api: Api, exerciseId: string, name: string, existing?: string, fields: Omit<FirstVariation, "extras"> = {}) {
  return api.json<any>("POST", `/v1/exercises/${exerciseId}/variations`, { name, existing_variation_name: existing, ...fields });
}

export async function makeVariant(api: Api, variationId: string, scheme: Scheme) {
  return api.json<any>("POST", "/v1/variants", { variation_id: variationId, ...scheme });
}

export async function makeSuperset(api: Api, members: { variationId: string; scheme: Scheme }[], name?: string) {
  return api.json<any>("POST", "/v1/supersets", {
    name,
    members: members.map((m) => ({ scheme: { variation_id: m.variationId, ...m.scheme } })),
  });
}

export async function makeGroup(api: Api, name: string) {
  return api.json<any>("POST", "/v1/routine-groups", { name });
}

export async function makeRoutine(api: Api, name: string, items: ({ variant_id: string } | { superset_id: string })[], groupId?: string) {
  return api.json<any>("POST", "/v1/routines", { name, group_id: groupId, items });
}

export const straight = (sets: number, reps: number, lb: number): Scheme => ({ style: "straight", sets, reps, target_weight: lb * 100 });
export const drop = (...steps: [reps: number, lb: number][]): Scheme => ({
  style: "drop",
  sets: 1,
  steps: steps.map(([reps, lb]) => ({ reps, target_weight: lb * 100 })),
});
