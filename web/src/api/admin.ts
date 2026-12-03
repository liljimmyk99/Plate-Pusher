/** Admin-only queries and mutations (use case 13). Members get 403 from every one of them. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { unwrap } from "./client";
import { useApi } from "./context";
import type { Schemas } from "./types";

export type AdminUser = Schemas["AdminUser"];
export type AdminUserCreate = Schemas["AdminUserCreate"];
export type AdminStatus = Schemas["AdminStatus"];

export const adminUsersKey = ["admin", "users"] as const;

export function useAdminUsers() {
  const api = useApi();
  return useQuery({
    queryKey: adminUsersKey,
    queryFn: ({ signal }) => unwrap(api.GET("/v1/admin/users", { signal })).then((r) => r.items),
  });
}

export function useCreateAdminUser() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AdminUserCreate) => unwrap(api.POST("/v1/admin/users", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: adminUsersKey }),
  });
}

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

/** The running server's version, uptime, database size and last backup. */
export function useAdminStatus() {
  const api = useApi();
  return useQuery({
    queryKey: adminStatusKey,
    queryFn: ({ signal }) => unwrap(api.GET("/v1/admin/status", { signal })),
  });
}
