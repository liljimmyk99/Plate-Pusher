import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { unwrap } from "./client";
import { useApi } from "./context";
import { meQueryKey } from "./me";
import type { Schemas } from "./types";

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

/**
 * Saves your display name; null clears it.
 *
 * @returns The mutation; it takes the new name.
 */
export function useUpdateMe() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (display_name: string | null) => unwrap(api.PATCH("/v1/me", { body: { display_name } })),
    onSuccess: (me) => queryClient.setQueryData(meQueryKey, me),
  });
}

/**
 * Settings' danger zone: deletes all training data, then refetches everything.
 *
 * @returns The mutation; it takes the word the user typed.
 */
export function useDeleteAllData() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (confirm: string) => unwrap(api.DELETE("/v1/me/data", { body: { confirm } })),
    onSuccess: () => {
      // Nothing cached about the deleted data may be shown again.
      queryClient.removeQueries({ type: "inactive" });
      return queryClient.invalidateQueries();
    },
  });
}

/**
 * The server's health and version (`GET /healthz`). A 503 still carries them, so it counts as
 * reachable; only a failed request is "Unreachable".
 *
 * @returns The query. It isn't retried, so an unreachable server shows at once.
 */
export function useHealth() {
  const api = useApi();
  return useQuery<Schemas["Health"]>({
    queryKey: ["health"],
    retry: false,
    queryFn: async ({ signal }) => {
      const { data, error, response } = await api.GET("/healthz", { signal });
      const body = data ?? (error as Schemas["Health"] | undefined);
      if (!body || typeof body !== "object" || !("version" in body)) throw new Error(`healthz answered ${response.status}`);
      return body;
    },
  });
}
