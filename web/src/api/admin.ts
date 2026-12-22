/** Admin-only queries and mutations (use case 13). Members get 403 from every one of them. */
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { unwrap } from "./client";
import { useApi } from "./context";
import { readServerEvents } from "./sse";
import type { Schemas } from "./types";

export type AdminUser = Schemas["AdminUser"];
export type AdminUserCreate = Schemas["AdminUserCreate"];
export type AdminStatus = Schemas["AdminStatus"];
export type BackupList = Schemas["BackupList"];
export type BackupRun = Schemas["BackupRun"];

export const adminUsersKey = ["admin", "users"] as const;

/**
 * Every user account.
 *
 * @returns The query; its data is the list of users.
 */
export function useAdminUsers() {
  const api = useApi();
  return useQuery({
    queryKey: adminUsersKey,
    queryFn: ({ signal }) => unwrap(api.GET("/v1/admin/users", { signal })).then((r) => r.items),
  });
}

/**
 * Creates a user, then refreshes the list.
 *
 * @returns The mutation; it takes the new user's fields.
 */
export function useCreateAdminUser() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AdminUserCreate) => unwrap(api.POST("/v1/admin/users", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: adminUsersKey }),
  });
}

/**
 * Sets a user's password, optionally making them choose their own at next sign-in.
 *
 * @returns The mutation; it takes the user's id, the password and `must_change_password`.
 */
export function useResetAdminUserPassword() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; password: string; must_change_password: boolean }) =>
      unwrap(
        api.POST("/v1/admin/users/{id}/password", {
          params: { path: { id: v.id } },
          body: { password: v.password, must_change_password: v.must_change_password },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: adminUsersKey }),
  });
}

export const adminStatusKey = ["admin", "status"] as const;

/**
 * The running server's version, uptime, database size and last backup.
 *
 * @returns The query.
 */
export function useAdminStatus() {
  const api = useApi();
  return useQuery({
    queryKey: adminStatusKey,
    queryFn: ({ signal }) => unwrap(api.GET("/v1/admin/status", { signal })),
  });
}

export const adminBackupsKey = ["admin", "backups"] as const;

/**
 * Backups: on or off, the folders, the run in progress, the next nightly and the snapshots (newest
 * first).
 *
 * @param refetchInterval - How often to refetch, in milliseconds, or a function of the query that
 *   decides; never by default.
 * @returns The query.
 */
export function useAdminBackups(refetchInterval?: number | ((q: { state: { data?: BackupList; dataUpdatedAt: number } }) => number | false)) {
  const api = useApi();
  return useQuery({
    queryKey: adminBackupsKey,
    queryFn: ({ signal }) => unwrap(api.GET("/v1/admin/backups", { signal })),
    refetchInterval,
  });
}

/**
 * Back up now. The answer is the running backup; follow it with `useBackupEvents`.
 *
 * @returns The mutation; it takes nothing.
 */
export function useStartBackup() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.POST("/v1/admin/backups")),
    onSuccess: (run) => {
      queryClient.setQueryData<BackupList>(adminBackupsKey, (list) => list && { ...list, running: run });
      void queryClient.invalidateQueries({ queryKey: adminBackupsKey });
    },
    // 409 backup_running: one is already going (maybe nightly); the list shows it.
    onError: () => void queryClient.invalidateQueries({ queryKey: adminBackupsKey }),
  });
}

/** How often the list is checked after the event stream drops. */
export const BACKUP_POLL_MS = 3000;

/**
 * Follows backup `id` live from `GET /v1/admin/backups/{id}/events` (Server-Sent Events, read with
 * fetch so the bearer token goes along). Until the first event it shows the run from the list. If
 * the stream drops before `finished`, it checks the list every few seconds until the run isn't
 * running: then the run is its snapshot, or `lost` (it failed, or the server restarted) when
 * there's none.
 *
 * @param id - The backup to follow, or undefined for none.
 * @returns The latest state of the run, if known, and whether it was lost.
 */
export function useBackupEvents(id: string | undefined): { run?: BackupRun; lost: boolean } {
  const api = useApi();
  const queryClient = useQueryClient();
  const [streamed, setStreamed] = useState<{ id: string; run?: BackupRun; droppedAt?: number }>();
  const current = streamed?.id === id ? streamed : undefined;
  const droppedAt = current?.droppedAt;
  const list = useAdminBackups((q) =>
    droppedAt !== undefined && (q.state.dataUpdatedAt < droppedAt || q.state.data?.running?.id === id) ? BACKUP_POLL_MS : false,
  );

  useEffect(() => {
    if (!id) return;
    const ctrl = new AbortController();
    void (async () => {
      try {
        const { response } = await api.GET("/v1/admin/backups/{id}/events", {
          params: { path: { id } },
          parseAs: "stream",
          signal: ctrl.signal,
        });
        if (!response.ok || !response.body) throw new Error(`events: HTTP ${response.status}`);
        for await (const { event, data } of readServerEvents(response.body)) {
          if (event !== "progress" && event !== "finished") continue;
          setStreamed({ id, run: JSON.parse(data) as BackupRun });
          if (event === "finished") {
            void queryClient.invalidateQueries({ queryKey: adminBackupsKey });
            return;
          }
        }
        throw new Error("events: stream ended early");
      } catch {
        if (ctrl.signal.aborted) return;
        setStreamed((s) => ({ id, run: s?.id === id ? s.run : undefined, droppedAt: Date.now() }));
        void queryClient.invalidateQueries({ queryKey: adminBackupsKey });
      }
    })();
    return () => ctrl.abort();
  }, [api, queryClient, id]);

  if (!id) return { lost: false };
  const data = list.data;
  const listRun = data?.running?.id === id ? data.running : undefined;
  if (droppedAt !== undefined && data && list.dataUpdatedAt >= droppedAt) {
    if (listRun) return { run: listRun, lost: false };
    const snapshot = data.snapshots.find((s) => s.id === id);
    return snapshot ? { run: snapshot, lost: false } : { run: current?.run, lost: true };
  }
  return { run: current?.run ?? listRun, lost: false };
}
