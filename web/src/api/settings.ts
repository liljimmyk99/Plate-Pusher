import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { unwrap } from "./client";
import { useApi } from "./context";

export const settingsKey = ["settings"] as const;
export const sessionsKey = ["sessions"] as const;

/** Server-side settings (the weekly goal). */
export function useSettings() {
  const api = useApi();
  return useQuery({ queryKey: settingsKey, queryFn: ({ signal }) => unwrap(api.GET("/v1/settings", { signal })) });
}

export function useSetWeeklyGoal() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (weekly_goal: number) => unwrap(api.PATCH("/v1/settings", { body: { weekly_goal } })),
    onSuccess: (s) => queryClient.setQueryData(settingsKey, s),
  });
}

/** The caller's signed-in devices. */
export function useSessions() {
  const api = useApi();
  return useQuery({ queryKey: sessionsKey, queryFn: ({ signal }) => unwrap(api.GET("/v1/sessions", { signal })).then((r) => r.items) });
}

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
