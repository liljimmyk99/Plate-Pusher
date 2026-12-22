import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { unwrap } from "./client";
import { useApi } from "./context";

export const settingsKey = ["settings"] as const;
export const sessionsKey = ["sessions"] as const;

/**
 * Server-side settings (the weekly goal).
 *
 * @returns The query.
 */
export function useSettings() {
  const api = useApi();
  return useQuery({ queryKey: settingsKey, queryFn: ({ signal }) => unwrap(api.GET("/v1/settings", { signal })) });
}

/**
 * Saves the weekly workout goal.
 *
 * @returns The mutation; it takes the new goal.
 */
export function useSetWeeklyGoal() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (weekly_goal: number) => unwrap(api.PATCH("/v1/settings", { body: { weekly_goal } })),
    onSuccess: (s) => queryClient.setQueryData(settingsKey, s),
  });
}

/**
 * The caller's signed-in devices.
 *
 * @returns The query; its data is the list of sessions.
 */
export function useSessions() {
  const api = useApi();
  return useQuery({ queryKey: sessionsKey, queryFn: ({ signal }) => unwrap(api.GET("/v1/sessions", { signal })).then((r) => r.items) });
}

/**
 * Signs out one device, or every device but this one.
 *
 * @returns The mutation; it takes a session's id or "others".
 */
export function useRevokeSession() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string | "others") =>
      id === "others"
        ? unwrap(api.POST("/v1/sessions/revoke-others"))
        : unwrap(api.DELETE("/v1/sessions/{id}", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: sessionsKey }),
  });
}
