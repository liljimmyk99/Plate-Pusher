/**
 * Queries and mutations for the log side: the workout in progress, its
 * entries and sets, deviations, target prompts and history. Server state
 * lives only in TanStack Query (web/AGENTS.md "Online-only"): nothing about
 * a workout is kept in localStorage.
 *
 * Set and entry mutations answer with the changed entry, which is written
 * straight into the cached workout so a logged set shows at once.
 */
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { unwrap } from "./client";
import { useApi } from "./context";
import { libKey } from "./library";
import type { Schemas } from "./types";

export type Workout = Schemas["Workout"];
export type WorkoutEntry = Schemas["WorkoutEntry"];
export type LoggedSet = Schemas["LoggedSet"];
export type SetSegment = Schemas["SetSegment"];
export type SegmentInput = Schemas["SegmentInput"];
export type TargetPrompt = Schemas["TargetPrompt"];
export type WorkoutSummary = Schemas["WorkoutSummary"];
export type EntryCreate = Schemas["EntryCreate"];
export type EntrySwap = Schemas["EntrySwap"];

export const workoutsKey = ["workouts"] as const;
export const currentWorkoutKey = [...workoutsKey, "current"] as const;
/**
 * The query key of one workout.
 *
 * @param id - The workout's id.
 * @returns The key.
 */
export const workoutKey = (id: string) => [...workoutsKey, "one", id] as const;
/**
 * The query key of a workout's finish summary.
 *
 * @param id - The workout's id.
 * @returns The key.
 */
export const summaryKey = (id: string) => [...workoutsKey, "summary", id] as const;

/**
 * The workout in progress, or null. Any device resumes it from here.
 *
 * @returns The query; its data is the workout or null.
 */
export function useCurrentWorkout() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: currentWorkoutKey,
    queryFn: async ({ signal }) => {
      const w = (await unwrap(api.GET("/v1/workouts/current", { signal }))).workout ?? null;
      if (w) queryClient.setQueryData(workoutKey(w.id), w);
      return w;
    },
  });
}

/**
 * One workout with its entries and sets.
 *
 * @param id - The workout's id; nothing is fetched while it is undefined.
 * @returns The query.
 */
export function useWorkout(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: workoutKey(id ?? ""),
    enabled: Boolean(id),
    queryFn: ({ signal }) => unwrap(api.GET("/v1/workouts/{id}", { params: { path: { id: id! } }, signal })),
  });
}

/**
 * Stores a fresh copy of a workout everywhere it is cached. A finished one stops being the workout
 * in progress.
 *
 * @param queryClient - The query cache.
 * @param w - The workout.
 */
export function putWorkout(queryClient: QueryClient, w: Workout) {
  queryClient.setQueryData(workoutKey(w.id), w);
  queryClient.setQueryData<Workout | null>(currentWorkoutKey, (cur) => (w.finished_at ? (cur?.id === w.id ? null : cur) : w));
}

/**
 * Replaces one entry inside the cached workout.
 *
 * @param queryClient - The query cache.
 * @param workoutId - The workout the entry belongs to.
 * @param entry - The entry as it is now.
 */
export function putEntry(queryClient: QueryClient, workoutId: string, entry: WorkoutEntry) {
  /**
   * Swaps the entry into a cached workout.
   *
   * @param w - The cached workout, if any.
   * @returns A copy with the new entry, or `w` itself when it is another workout or none.
   */
  const update = (w: Workout | null | undefined) =>
    w && w.id === workoutId ? { ...w, entries: w.entries.map((e) => (e.id === entry.id ? entry : e)) } : w;
  queryClient.setQueryData<Workout>(workoutKey(workoutId), (w) => update(w) ?? undefined);
  queryClient.setQueryData<Workout | null>(currentWorkoutKey, (w) => update(w) ?? null);
}

/**
 * Refreshes everything derived from workouts: history, last done, Suggested.
 *
 * @param queryClient - The query cache.
 */
function refreshDerived(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: [...workoutsKey, "list"] });
  void queryClient.invalidateQueries({ queryKey: libKey });
}

/**
 * Starts a workout, from a routine or empty, and caches it as the one in progress.
 *
 * @returns The mutation; it takes the date and an optional routine id.
 */
export function useStartWorkout() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Schemas["WorkoutStart"]) => unwrap(api.POST("/v1/workouts", { body })),
    onSuccess: (w) => putWorkout(queryClient, w),
  });
}

/**
 * Finishes a workout, caches its summary and refreshes everything derived from it.
 *
 * @returns The mutation; it takes the workout's id.
 */
export function useFinishWorkout() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/v1/workouts/{id}/finish", { params: { path: { id } } })),
    onSuccess: (s) => {
      queryClient.setQueryData(summaryKey(s.workout.id), s);
      putWorkout(queryClient, s.workout);
      queryClient.setQueryData(currentWorkoutKey, null);
      refreshDerived(queryClient);
    },
  });
}

/**
 * A finished workout's summary: totals, unanswered prompts and new PRs. Finishing fills it in;
 * after a reload it is fetched again.
 *
 * @param id - The workout's id; nothing is fetched while it is undefined.
 * @returns The query.
 */
export function useWorkoutSummary(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: summaryKey(id ?? ""),
    enabled: Boolean(id),
    queryFn: ({ signal }) => unwrap(api.GET("/v1/workouts/{id}/summary", { params: { path: { id: id! } }, signal })),
  });
}

/**
 * Discards the workout in progress or deletes a past one.
 *
 * @returns The mutation; it takes the workout's id.
 */
export function useDeleteWorkout() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE("/v1/workouts/{id}", { params: { path: { id } } })),
    onSuccess: (_, id) => {
      queryClient.setQueryData<Workout | null>(currentWorkoutKey, (cur) => (cur?.id === id ? null : cur));
      queryClient.removeQueries({ queryKey: workoutKey(id) });
      refreshDerived(queryClient);
    },
  });
}

type EntryRef = { workoutId: string; entryId: string };
/**
 * The path parameters of an entry's routes.
 *
 * @param r - The workout's and the entry's ids.
 * @returns The parameters, for openapi-fetch.
 */
const entryPath = (r: EntryRef) => ({ path: { id: r.workoutId, entry_id: r.entryId } });

/**
 * Logs one set. The client id makes a retry safe: the server never logs it twice.
 *
 * @returns The mutation; it takes the entry and the set.
 */
export function useLogSet() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: EntryRef & { body: Schemas["SetCreate"] }) =>
      unwrap(api.POST("/v1/workouts/{id}/entries/{entry_id}/sets", { params: entryPath(v), body: v.body })),
    onSuccess: (e, v) => {
      putEntry(queryClient, v.workoutId, e);
      void queryClient.invalidateQueries({ queryKey: [...workoutsKey, "list"] });
    },
  });
}

/**
 * Replaces a logged set's segments (its weights and counts).
 *
 * @returns The mutation; it takes the entry, the set's id and the new segments.
 */
export function useUpdateSet() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: EntryRef & { setId: string; segments: SegmentInput[] }) =>
      unwrap(
        api.PATCH("/v1/workouts/{id}/entries/{entry_id}/sets/{set_id}", {
          params: { path: { id: v.workoutId, entry_id: v.entryId, set_id: v.setId } },
          body: { segments: v.segments },
        }),
      ),
    onSuccess: (e, v) => putEntry(queryClient, v.workoutId, e),
  });
}

/**
 * Deletes a logged set.
 *
 * @returns The mutation; it takes the entry and the set's id.
 */
export function useDeleteSet() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: EntryRef & { setId: string }) =>
      unwrap(
        api.DELETE("/v1/workouts/{id}/entries/{entry_id}/sets/{set_id}", {
          params: { path: { id: v.workoutId, entry_id: v.entryId, set_id: v.setId } },
        }),
      ),
    onSuccess: (e, v) => putEntry(queryClient, v.workoutId, e),
  });
}

/**
 * Logs sets from shorthand ("3x10 @135", "10@135 > 8@115"); parsed by the API.
 *
 * @returns The mutation; it takes the entry, the shorthand and an idempotency key.
 */
export function useExpandShorthand() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: EntryRef & { shorthand: string; clientId: string }) =>
      unwrap(
        api.POST("/v1/workouts/{id}/entries/{entry_id}/sets/expand", {
          params: entryPath(v),
          body: { shorthand: v.shorthand, client_id: v.clientId },
        }),
      ),
    onSuccess: (e, v) => putEntry(queryClient, v.workoutId, e),
  });
}

/**
 * A fresh idempotency key for a set.
 *
 * @returns A random id, a UUID where the browser can make one.
 */
export function newClientId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID().slice(0, 36);
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Adds an exercise or superset that isn't in the routine to the workout. Like every mid-workout
 * deviation (use case 7), it never changes the routine.
 *
 * @returns The mutation; it takes the workout's id and the entry.
 */
export function useAddEntry() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { workoutId: string; body: EntryCreate }) =>
      unwrap(api.POST("/v1/workouts/{id}/entries", { params: { path: { id: v.workoutId } }, body: v.body })),
    onSuccess: (w) => putWorkout(queryClient, w),
  });
}

/**
 * Reorders a workout's entries.
 *
 * @returns The mutation; it takes the workout's id and the entry ids in their new order.
 */
export function useReorderEntries() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { workoutId: string; ids: string[] }) =>
      unwrap(api.PUT("/v1/workouts/{id}/entries/order", { params: { path: { id: v.workoutId } }, body: { ids: v.ids } })),
    onSuccess: (w) => putWorkout(queryClient, w),
  });
}

/**
 * Removes an entry from the workout.
 *
 * @returns The mutation; it takes the entry.
 */
export function useRemoveEntry() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: EntryRef) => unwrap(api.DELETE("/v1/workouts/{id}/entries/{entry_id}", { params: entryPath(v) })),
    onSuccess: (w) => putWorkout(queryClient, w),
  });
}

/**
 * Skip, undo a skip, swap, or set a note: each answers with the entry.
 *
 * @returns The mutation; it takes the entry, the action and what the action needs.
 */
export function useEntryAction() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      v: EntryRef &
        ({ action: "skip" } | { action: "unskip" } | { action: "swap"; body: EntrySwap } | { action: "note"; notes: string | null }),
    ) => {
      const params = entryPath(v);
      switch (v.action) {
        case "skip":
          return unwrap(api.POST("/v1/workouts/{id}/entries/{entry_id}/skip", { params }));
        case "unskip":
          return unwrap(api.POST("/v1/workouts/{id}/entries/{entry_id}/unskip", { params }));
        case "swap":
          return unwrap(api.POST("/v1/workouts/{id}/entries/{entry_id}/swap", { params, body: v.body }));
        case "note":
          return unwrap(api.PATCH("/v1/workouts/{id}/entries/{entry_id}", { params, body: { notes: v.notes } }));
      }
    },
    onSuccess: (e, v) => putEntry(queryClient, v.workoutId, e),
  });
}

/**
 * Answers an entry's target prompt. "update" changes the target load of the entry's own variants,
 * so every routine using them shows the new target; logged weights never change.
 *
 * @returns The mutation; it takes the entry and the decision.
 */
export function useDecideTarget() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: EntryRef & { decision: Schemas["Decision"] }) =>
      unwrap(api.POST("/v1/workouts/{id}/entries/{entry_id}/target-decision", { params: entryPath(v), body: { decision: v.decision } })),
    onSuccess: (e, v) => {
      putEntry(queryClient, v.workoutId, e);
      if (v.decision === "update") void queryClient.invalidateQueries({ queryKey: libKey });
    },
  });
}

/**
 * True when the entry has a target prompt nobody has answered yet.
 *
 * @param e - The entry.
 * @returns Whether its prompt still needs an answer.
 */
export const unanswered = (e: WorkoutEntry) => e.target_prompts.length > 0 && e.target_decision == null;

export type WorkoutListItem = Schemas["WorkoutListItem"];
export type WeekProgress = Schemas["WeekProgress"];
export type HistoryFilter = { from?: string; to?: string; routineId?: string };

/**
 * Finished workouts, newest first, a page at a time ("Load older workouts").
 *
 * @param filter - An optional date range and routine.
 * @returns The infinite query.
 */
export function useHistory(filter: HistoryFilter) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: [...workoutsKey, "list", filter],
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: Schemas["WorkoutPage"]) => last.next_cursor ?? undefined,
    queryFn: ({ pageParam, signal }) =>
      unwrap(
        api.GET("/v1/workouts", {
          params: { query: { from: filter.from, to: filter.to, routine_id: filter.routineId, cursor: pageParam, limit: 20 } },
          signal,
        }),
      ),
  });
}

/**
 * Changes a workout's date or notes; never a target.
 *
 * @returns The mutation; it takes the workout's id and the fields to change.
 */
export function useUpdateWorkout() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; body: Schemas["WorkoutUpdate"] }) =>
      unwrap(api.PATCH("/v1/workouts/{id}", { params: { path: { id: v.id } }, body: v.body })),
    onSuccess: (w) => {
      putWorkout(queryClient, w);
      refreshDerived(queryClient);
    },
  });
}

/**
 * Finished workouts in a date range (one page): Today's week and last workout.
 *
 * @param from - The first day, YYYY-MM-DD, or undefined for no start.
 * @param to - The last day, YYYY-MM-DD, or undefined for no end.
 * @param limit - How many workouts to fetch at most.
 * @returns The query.
 */
export function useWorkoutsInRange(from: string | undefined, to: string | undefined, limit = 20) {
  const api = useApi();
  return useQuery({
    queryKey: [...workoutsKey, "list", "range", from, to, limit],
    queryFn: ({ signal }) => unwrap(api.GET("/v1/workouts", { params: { query: { from, to, limit } }, signal })),
  });
}
