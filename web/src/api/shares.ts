/**
 * Share files (use case 21): building one is a read-only GET; the recipient
 * previews it (stateless) and imports it as a copy, which is recorded as an
 * import with format `share`.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { analyticsKey } from "./analytics";
import { unwrap } from "./client";
import { useApi } from "./context";
import { importsKey } from "./imports";
import { libKey } from "./library";
import type { Schemas } from "./types";

export type ShareFile = Schemas["ShareFile"];
export type ShareKind = Schemas["ShareKind"];
export type ShareReview = Schemas["ShareReview"];
export type ShareImportRequest = Schemas["ShareImportRequest"];
export type ShareImportResult = Schemas["ShareImportResult"];

/**
 * The share file for a routine, exercise or finished workout. Read-only.
 *
 * @param kind - What is being shared.
 * @param id - Its id.
 * @param weights - Whether to include weights.
 * @param enabled - Whether to fetch it yet.
 * @returns The query.
 */
export function useShareFile(kind: ShareKind, id: string, weights: boolean, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ["shares", kind, id, weights],
    enabled,
    gcTime: 0,
    queryFn: ({ signal }) => {
      const params = { path: { id }, query: { weights } };
      const opts = { params, signal };
      return kind === "routine"
        ? unwrap(api.GET("/v1/routines/{id}/share", opts))
        : kind === "exercise"
          ? unwrap(api.GET("/v1/exercises/{id}/share", opts))
          : unwrap(api.GET("/v1/workouts/{id}/share", opts));
    },
  });
}

/**
 * Reads a share against the caller's library. Stateless.
 *
 * @param share - The share file, as read in the browser.
 * @returns The query; its data is the review.
 */
export function usePreviewShare(share: ShareFile) {
  const api = useApi();
  return useQuery({
    queryKey: ["shares", "preview", share.shared_at, share.kind, JSON.stringify(share.exercises.map((e) => e.name))],
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => unwrap(api.POST("/v1/shares/preview", { body: share, signal })),
  });
}

/**
 * Imports a share as a copy, then refreshes imports, the library and analytics.
 *
 * @returns The mutation; it takes the share and the answers given in review.
 */
export function useImportShare() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ShareImportRequest) => unwrap(api.POST("/v1/shares/import", { body })),
    onSuccess: () => Promise.all([importsKey, libKey, analyticsKey].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
}
