/**
 * Analytics (use case 11): derived, read-only numbers. Their query keys sit
 * under the library key, which every workout and library change already
 * refreshes, so a finished workout or a new target shows at once.
 */
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { unwrap } from "./client";
import { useApi } from "./context";
import { libKey } from "./library";
import type { Schemas } from "./types";

export type WeeklyAnalytics = Schemas["WeeklyAnalytics"];
export type WeekTotals = Schemas["WeekTotals"];
export type Frequency = Schemas["Frequency"];
export type PersonalRecord = Schemas["PersonalRecord"];
export type VariantProgression = Schemas["VariantProgression"];
export type ProgressionPoint = Schemas["ProgressionPoint"];
export type VariantStats = Schemas["VariantStats"];
export type ExerciseOverview = Schemas["ExerciseOverview"];

export const analyticsKey = [...libKey, "analytics"] as const;

/**
 * Reps and volume per week (every week of the range) and per workout.
 *
 * @param from - The first day, YYYY-MM-DD.
 * @param to - The last day, YYYY-MM-DD.
 * @returns The query.
 */
export function useWeekly(from: string, to: string) {
  const api = useApi();
  return useQuery({
    queryKey: [...analyticsKey, "weekly", from, to],
    queryFn: ({ signal }) => unwrap(api.GET("/v1/analytics/weekly", { params: { query: { from, to } }, signal })),
  });
}

/**
 * Workouts per week (the last `weeks`, ending with today's) and the weekly streaks.
 *
 * @param today - The device's local date, YYYY-MM-DD, since the server has none.
 * @param weeks - How many weeks to cover.
 * @returns The query.
 */
export function useFrequency(today: string, weeks = 12) {
  const api = useApi();
  return useQuery({
    queryKey: [...analyticsKey, "frequency", today, weeks],
    queryFn: ({ signal }) => unwrap(api.GET("/v1/analytics/frequency", { params: { query: { today, weeks } }, signal })),
  });
}

/**
 * The most recent PRs.
 *
 * @param limit - How many to fetch at most.
 * @returns The query; its data is the list of PRs.
 */
export function useRecords(limit = 10) {
  const api = useApi();
  return useQuery({
    queryKey: [...analyticsKey, "records", limit],
    queryFn: ({ signal }) => unwrap(api.GET("/v1/analytics/records", { params: { query: { limit } }, signal })).then((r) => r.items),
  });
}

/**
 * A variant's progression: one point per workout, with the target then.
 *
 * @param id - The variant's id; nothing is fetched while it is undefined.
 * @returns The query.
 */
export function useVariantProgression(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: [...analyticsKey, "progression", id],
    enabled: Boolean(id),
    queryFn: ({ signal }) => unwrap(api.GET("/v1/variants/{id}/progression", { params: { path: { id: id! } }, signal })),
  });
}

/**
 * Every workout a variant was done in, newest first, a page at a time.
 *
 * @param id - The variant's id; nothing is fetched while it is undefined.
 * @returns The infinite query.
 */
export function useVariantHistory(id: string | undefined) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: [...analyticsKey, "variant-history", id],
    enabled: Boolean(id),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      unwrap(api.GET("/v1/variants/{id}/history", { params: { path: { id: id! }, query: { cursor: pageParam, limit: 10 } }, signal })),
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
}
