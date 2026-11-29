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
export const workoutKey = (id: string) => [...workoutsKey, "one", id] as const;
export const summaryKey = (id: string) => [...workoutsKey, "summary", id] as const;

/** The workout in progress, or null. Any device resumes it from here. */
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

export function useWorkout(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: workoutKey(id ?? ""),
    enabled: Boolean(id),
    queryFn: ({ signal }) => unwrap(api.GET("/v1/workouts/{id}", { params: { path: { id: id! } }, signal })),
  });
}

/** Stores a fresh copy of a workout everywhere it is cached. */
export function putWorkout(queryClient: QueryClient, w: Workout) {
  queryClient.setQueryData(workoutKey(w.id), w);
  queryClient.setQueryData<Workout | null>(currentWorkoutKey, (cur) => (w.finished_at ? (cur?.id === w.id ? null : cur) : w));
}

/** Replaces one entry inside the cached workout. */
export function putEntry(queryClient: QueryClient, workoutId: string, entry: WorkoutEntry) {
  const update = (w: Workout | null | undefined) =>
    w && w.id === workoutId ? { ...w, entries: w.entries.map((e) => (e.id === entry.id ? entry : e)) } : w;
  queryClient.setQueryData<Workout>(workoutKey(workoutId), (w) => update(w) ?? undefined);
  queryClient.setQueryData<Workout | null>(currentWorkoutKey, (w) => update(w) ?? null);
}

/** Refreshes everything derived from workouts: history, last done, Suggested. */
function refreshDerived(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: [...workoutsKey, "list"] });
  void queryClient.invalidateQueries({ queryKey: libKey });
}

export function useStartWorkout() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Schemas["WorkoutStart"]) => unwrap(api.POST("/v1/workouts", { body })),
    onSuccess: (w) => putWorkout(queryClient, w),
  });
}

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
 * A finished workout's summary: totals, unanswered prompts and new PRs.
 * Finishing fills it in; after a reload it is fetched again.
 */
export function useWorkoutSummary(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: summaryKey(id ?? ""),
    enabled: Boolean(id),
    queryFn: ({ signal }) => unwrap(api.GET("/v1/workouts/{id}/summary", { params: { path: { id: id! } }, signal })),
  });
}

/** Discards the workout in progress or deletes a past one. */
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
const entryPath = (r: EntryRef) => ({ path: { id: r.workoutId, entry_id: r.entryId } });

/** Logs one set. The client id makes a retry safe: the server never logs it twice. */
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

/** Logs sets from shorthand ("3x10 @135", "10@135 > 8@115"); parsed by the API. */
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

/** A fresh idempotency key for a set. */
export function newClientId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID().slice(0, 36);
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Mid-workout deviations (use case 7). None of them changes the routine. */
export function useAddEntry() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { workoutId: string; body: EntryCreate }) =>
      unwrap(api.POST("/v1/workouts/{id}/entries", { params: { path: { id: v.workoutId } }, body: v.body })),
    onSuccess: (w) => putWorkout(queryClient, w),
  });
}

export function useReorderEntries() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { workoutId: string; ids: string[] }) =>
      unwrap(api.PUT("/v1/workouts/{id}/entries/order", { params: { path: { id: v.workoutId } }, body: { ids: v.ids } })),
    onSuccess: (w) => putWorkout(queryClient, w),
  });
}

export function useRemoveEntry() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: EntryRef) => unwrap(api.DELETE("/v1/workouts/{id}/entries/{entry_id}", { params: entryPath(v) })),
    onSuccess: (w) => putWorkout(queryClient, w),
  });
}

/** Skip, undo a skip, swap, or set a note: each answers with the entry. */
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
 * Answers an entry's target prompt. "update" changes the target load of the
 * entry's own variants, so every routine using them shows the new target;
 * logged weights never change.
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

/** True when the entry has a target prompt nobody has answered yet. */
export const unanswered = (e: WorkoutEntry) => e.target_prompts.length > 0 && e.target_decision == null;

export type WorkoutListItem = Schemas["WorkoutListItem"];
export type WeekProgress = Schemas["WeekProgress"];
export type HistoryFilter = { from?: string; to?: string; routineId?: string };

/** Finished workouts, newest first, a page at a time ("Load older workouts"). */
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

/** Changes a workout's date or notes; never a target. */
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

/** Finished workouts in a date range (one page): Today's week and last workout. */
export function useWorkoutsInRange(from: string | undefined, to: string | undefined, limit = 20) {
  const api = useApi();
  return useQuery({
    queryKey: [...workoutsKey, "list", "range", from, to, limit],
    queryFn: ({ signal }) => unwrap(api.GET("/v1/workouts", { params: { query: { from, to, limit } }, signal })),
  });
}
