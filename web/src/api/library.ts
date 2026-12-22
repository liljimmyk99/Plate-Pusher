/**
 * Queries and mutations for the plan side: muscle groups, exercises,
 * variations, variants, supersets, routine groups and routines. Every key
 * starts with "lib", and every mutation refreshes all of them: the data is
 * small, and one change (a target load, say) shows in many places.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { unwrap } from "./client";
import { useApi } from "./context";
import type { Schemas } from "./types";
import { localToday } from "@/lib/dates";

export const libKey = ["lib"] as const;

export type MuscleGroup = Schemas["MuscleGroup"];
export type Exercise = Schemas["Exercise"];
export type Variation = Schemas["Variation"];
export type Variant = Schemas["Variant"];
export type ExercisePageData = Schemas["ExercisePage"];
export type VariantScheme = Schemas["VariantScheme"];
export type Superset = Schemas["Superset"];
export type RoutineGroup = Schemas["RoutineGroup"];
export type Routine = Schemas["Routine"];
export type RoutineDetail = Schemas["RoutineDetail"];
export type RoutineItemInput = Schemas["RoutineItemInput"];

/**
 * The user's muscle groups, in their order.
 *
 * @param includeDeprecated - Whether to list deprecated ones too.
 * @returns The query; its data is the list.
 */
export function useMuscleGroups(includeDeprecated = false) {
  const api = useApi();
  return useQuery({
    queryKey: [...libKey, "muscle-groups", includeDeprecated],
    queryFn: ({ signal }) =>
      unwrap(api.GET("/v1/muscle-groups", { params: { query: { include_deprecated: includeDeprecated } }, signal })).then(
        (r) => r.items,
      ),
  });
}

/**
 * The exercise library.
 *
 * @param filter - `includeArchived` lists archived exercises too.
 * @returns The query; its data is the list.
 */
export function useExercises(filter: { includeArchived?: boolean } = {}) {
  const api = useApi();
  const includeArchived = filter.includeArchived ?? false;
  return useQuery({
    queryKey: [...libKey, "exercises", includeArchived],
    queryFn: ({ signal }) =>
      unwrap(api.GET("/v1/exercises", { params: { query: { include_archived: includeArchived } }, signal })).then((r) => r.items),
  });
}

/**
 * One exercise, with its variations.
 *
 * @param id - The exercise's id; nothing is fetched while it is undefined.
 * @returns The query.
 */
export function useExercise(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: [...libKey, "exercise", id],
    enabled: Boolean(id),
    queryFn: ({ signal }) => unwrap(api.GET("/v1/exercises/{id}", { params: { path: { id: id! } }, signal })),
  });
}

/**
 * Everything the exercise page shows, as of the device's local date.
 *
 * @param id - The exercise's id; nothing is fetched while it is undefined.
 * @returns The query.
 */
export function useExercisePage(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: [...libKey, "exercise-page", id],
    enabled: Boolean(id),
    queryFn: ({ signal }) => unwrap(api.GET("/v1/exercises/{id}/page", { params: { path: { id: id! }, query: { today: localToday() } }, signal })),
  });
}

/**
 * An exercise's variants.
 *
 * @param exerciseId - The exercise's id; nothing is fetched while it is undefined.
 * @param includeArchived - Whether to list archived ones too.
 * @returns The query; its data is the list.
 */
export function useVariants(exerciseId: string | undefined, includeArchived = false) {
  const api = useApi();
  return useQuery({
    queryKey: [...libKey, "variants", exerciseId, includeArchived],
    enabled: Boolean(exerciseId),
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/v1/variants", { params: { query: { exercise_id: exerciseId!, include_archived: includeArchived } }, signal }),
      ).then((r) => r.items),
  });
}

/**
 * The user's supersets.
 *
 * @param includeArchived - Whether to list archived ones too.
 * @returns The query; its data is the list.
 */
export function useSupersets(includeArchived = false) {
  const api = useApi();
  return useQuery({
    queryKey: [...libKey, "supersets", includeArchived],
    queryFn: ({ signal }) =>
      unwrap(api.GET("/v1/supersets", { params: { query: { include_archived: includeArchived } }, signal })).then((r) => r.items),
  });
}

/**
 * The user's routine groups, in their order.
 *
 * @returns The query; its data is the list.
 */
export function useRoutineGroups() {
  const api = useApi();
  return useQuery({
    queryKey: [...libKey, "routine-groups"],
    queryFn: ({ signal }) => unwrap(api.GET("/v1/routine-groups", { signal })).then((r) => r.items),
  });
}

/**
 * Every routine, without its items.
 *
 * @returns The query; its data is the list.
 */
export function useRoutines() {
  const api = useApi();
  return useQuery({
    queryKey: [...libKey, "routines"],
    queryFn: ({ signal }) => unwrap(api.GET("/v1/routines", { signal })).then((r) => r.items),
  });
}

/**
 * One routine with its items.
 *
 * @param id - The routine's id; nothing is fetched while it is undefined.
 * @returns The query.
 */
export function useRoutine(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: [...libKey, "routine", id],
    enabled: Boolean(id),
    queryFn: ({ signal }) => unwrap(api.GET("/v1/routines/{id}", { params: { path: { id: id! } }, signal })),
  });
}

/**
 * A mutation that refreshes every library query when it succeeds. `fn` gets the typed client;
 * errors are ApiErrors (branch on `code`).
 *
 * @param fn - Makes the API call from the client and the mutation's variables.
 * @returns The mutation; it takes `fn`'s variables.
 */
export function useLibMutation<TVars, TData>(fn: (api: ReturnType<typeof useApi>, vars: TVars) => Promise<TData>) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: TVars) => fn(api, vars),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: libKey }),
  });
}
