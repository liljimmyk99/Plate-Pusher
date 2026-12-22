/**
 * Exports (use case 17): the workout log as CSV and a full JSON backup. Both
 * are read-only; the API only remembers when each was last made.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { unwrap } from "./client";
import { useApi } from "./context";
import { saveBlob } from "./imports";
import { shareFileName } from "@/lib/share";

export const exportStatusKey = ["exports", "status"] as const;

/**
 * When each export was last made.
 *
 * @returns The query.
 */
export function useExportStatus() {
  const api = useApi();
  return useQuery({ queryKey: exportStatusKey, queryFn: ({ signal }) => unwrap(api.GET("/v1/exports/status", { signal })) });
}

/**
 * Downloads the workout log CSV for an optional date range (YYYY-MM-DD, inclusive).
 *
 * @returns The mutation; it takes the range, either end of which may be left out.
 */
export function useExportWorkoutsCsv() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (range: { from?: string; to?: string }) => {
      const blob = await unwrap(
        api.GET("/v1/exports/workouts.csv", {
          params: { query: { from: range.from || undefined, to: range.to || undefined } },
          parseAs: "blob",
        }),
      );
      saveBlob(blob as Blob, "plate-pusher-workouts.csv");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: exportStatusKey }),
  });
}

/**
 * Downloads the full JSON backup.
 *
 * @returns The mutation; it takes nothing.
 */
export function useExportBackupJson() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const blob = await unwrap(api.GET("/v1/exports/backup.json", { parseAs: "blob" }));
      saveBlob(blob as Blob, "plate-pusher-backup.json");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: exportStatusKey }),
  });
}

/**
 * Downloads every exercise as a share file, which imports on the Import tab.
 *
 * @returns The mutation; it takes nothing.
 */
export function useExportLibraryShare() {
  const api = useApi();
  return useMutation({
    mutationFn: async () => {
      const share = await unwrap(api.GET("/v1/shares/library", { params: { query: { weights: true } } }));
      saveBlob(new Blob([JSON.stringify(share, null, 2)], { type: "application/json" }), shareFileName(share));
    },
  });
}
