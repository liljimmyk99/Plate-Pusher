/**
 * Global search (use case 20). Exercises and routines all come with every page;
 * workouts come 20 at a time from `workouts_offset`.
 */
import { useInfiniteQuery } from "@tanstack/react-query";
import { unwrap } from "./client";
import { useApi } from "./context";
import type { Schemas } from "./types";

export type SearchResults = Schemas["SearchResults"];
export type SearchExercise = Schemas["SearchExercise"];
export type SearchRoutine = Schemas["SearchRoutine"];
export type SearchWorkout = Schemas["SearchWorkout"];

/** The longest text the API takes. */
export const SEARCH_MAX_LENGTH = 100;

/**
 * Results for `q`; nothing is fetched while it is empty.
 *
 * @param q - The search text.
 * @returns The infinite query; each page adds more workouts.
 */
export function useSearch(q: string) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: ["search", q],
    enabled: q !== "",
    // Anything may have changed since the last visit.
    staleTime: 0,
    initialPageParam: 0,
    getNextPageParam: (last: SearchResults, pages: SearchResults[]) => {
      const loaded = pages.reduce((n, p) => n + p.workouts.length, 0);
      return last.workouts.length > 0 && loaded < last.workout_total ? loaded : undefined;
    },
    queryFn: ({ pageParam, signal }) =>
      unwrap(api.GET("/v1/search", { params: { query: { q, workouts_offset: pageParam } }, signal })),
  });
}
