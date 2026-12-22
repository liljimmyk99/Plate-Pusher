/**
 * Arranging library data through the API, for specs where the UI isn't what
 * is being tested (e2e/AGENTS.md). Generic names only.
 */
import type { Api } from "./stack";

export type Scheme =
  | { style: "straight"; sets: number; reps: number; target_weight: number }
  | { style: "straight"; sets: number; target_seconds: number }
  | { style: "drop"; sets: number; steps: { reps: number; target_weight: number }[] };

/**
 * Lists the user's muscle groups, deprecated ones included.
 * @param api - The user's API client.
 * @returns Each group's id by its name.
 */
export async function groupIds(api: Api): Promise<Record<string, string>> {
  const { items } = await api.json<{ items: { id: string; name: string }[] }>("GET", "/v1/muscle-groups?include_deprecated=true");
  return Object.fromEntries(items.map((g) => [g.name, g.id]));
}

export type FirstVariation = { tracking?: "weight_reps" | "duration"; load?: "weighted" | "bodyweight" | "assisted"; notes?: string; extras?: string[] };

/**
 * Creates an exercise in one or more muscle groups, with its unnamed first variation.
 * @param api - The user's API client.
 * @param name - The exercise's name.
 * @param groups - One muscle group's name, or several.
 * @param first - The first variation's fields; `extras` are its extra muscle groups, by name.
 * @returns The created exercise.
 */
export async function makeExercise(api: Api, name: string, groups: string | string[] = "Arms", first: FirstVariation = {}) {
  const g = await groupIds(api);
  const { extras = [], ...fields } = first;
  return api.json<any>("POST", "/v1/exercises", {
    name,
    muscle_group_ids: [groups].flat().map((n) => g[n]),
    first_variation: { tracking: "weight_reps", load: "weighted", ...fields, extra_muscle_group_ids: extras.map((n) => g[n]) },
  });
}

/**
 * Adds a variation to an exercise.
 * @param api - The user's API client.
 * @param exerciseId - The exercise's id.
 * @param name - The new variation's name.
 * @param existing - A name for the unnamed first variation, when there is one.
 * @param fields - The new variation's other fields.
 * @returns The created variation.
 */
export async function makeVariation(api: Api, exerciseId: string, name: string, existing?: string, fields: Omit<FirstVariation, "extras"> = {}) {
  return api.json<any>("POST", `/v1/exercises/${exerciseId}/variations`, { name, existing_variation_name: existing, ...fields });
}

/**
 * Creates an isolated variant, or gets the one that already has this scheme.
 * @param api - The user's API client.
 * @param variationId - The variation's id.
 * @param scheme - The scheme and target load.
 * @returns The variant.
 */
export async function makeVariant(api: Api, variationId: string, scheme: Scheme) {
  return api.json<any>("POST", "/v1/variants", { variation_id: variationId, ...scheme });
}

/**
 * Creates a superset.
 * @param api - The user's API client.
 * @param members - Each member's variation id and scheme, in order.
 * @param name - The superset's name, if it has one.
 * @returns The created superset.
 */
export async function makeSuperset(api: Api, members: { variationId: string; scheme: Scheme }[], name?: string) {
  return api.json<any>("POST", "/v1/supersets", {
    name,
    members: members.map((m) => ({ scheme: { variation_id: m.variationId, ...m.scheme } })),
  });
}

/**
 * Creates an empty routine group.
 * @param api - The user's API client.
 * @param name - The group's name.
 * @returns The created group.
 */
export async function makeGroup(api: Api, name: string) {
  return api.json<any>("POST", "/v1/routine-groups", { name });
}

/**
 * Creates a routine.
 * @param api - The user's API client.
 * @param name - The routine's name.
 * @param items - Its variants and supersets by id, in order.
 * @param groupId - The routine group's id; left out for No group.
 * @returns The created routine with its items.
 */
export async function makeRoutine(api: Api, name: string, items: ({ variant_id: string } | { superset_id: string })[], groupId?: string) {
  return api.json<any>("POST", "/v1/routines", { name, group_id: groupId, items });
}

/**
 * Builds a straight scheme.
 * @param sets - The number of sets.
 * @param reps - The reps of each set.
 * @param lb - The target weight in pounds.
 * @returns The scheme, with its weight in hundredths of a pound.
 */
export const straight = (sets: number, reps: number, lb: number): Scheme => ({ style: "straight", sets, reps, target_weight: lb * 100 });

/**
 * Builds a one-set drop scheme.
 * @param steps - Each step's reps and target weight in pounds, in order.
 * @returns The scheme, with its weights in hundredths of a pound.
 */
export const drop = (...steps: [reps: number, lb: number][]): Scheme => ({
  style: "drop",
  sets: 1,
  steps: steps.map(([reps, lb]) => ({ reps, target_weight: lb * 100 })),
});
