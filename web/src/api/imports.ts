/**
 * Queries and mutations for importing past workouts (use case 12): upload a
 * file, review it, import it, undo it. An import writes workouts, and maybe
 * exercises, variants and aliases, so committing or undoing one refreshes
 * every query that shows them.
 */
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { unwrap } from "./client";
import { useApi } from "./context";
import { analyticsKey } from "./analytics";
import { libKey } from "./library";
import type { Schemas } from "./types";
import { workoutsKey } from "./workouts";

export type ImportSummary = Schemas["ImportSummary"];
export type ImportReview = Schemas["ImportReview"];
export type ImportRow = Schemas["ImportRow"];
export type ImportMember = Schemas["ImportMember"];
export type ImportName = Schemas["ImportName"];
export type ImportExercise = Schemas["ImportExercise"];
export type ImportResolution = Schemas["ImportResolution"];
export type ImportCommit = Schemas["ImportCommit"];
export type ImportUndoPreview = Schemas["ImportUndoPreview"];
export type ImportRowChanges = Schemas["ImportRowChanges"];
export type ImportRowsResult = Schemas["ImportRowsResult"];
export type ImportEditHistory = Schemas["ImportEditHistory"];
export type ImportEditAction = Schemas["ImportEditAction"];

export const importsKey = ["imports"] as const;
/**
 * The query key of one import's review.
 *
 * @param id - The import's id.
 * @returns The key.
 */
export const importKey = (id: string) => [...importsKey, "one", id] as const;

/**
 * The user's imports, newest first.
 *
 * @returns The query; its data is the list of imports.
 */
export function useImports() {
  const api = useApi();
  return useQuery({
    queryKey: [...importsKey, "list"],
    queryFn: ({ signal }) => unwrap(api.GET("/v1/imports", { signal })).then((r) => r.items),
  });
}

/**
 * An import's review (while in review) or its result.
 *
 * @param id - The import's id; nothing is fetched while it is undefined.
 * @returns The query.
 */
export function useImportReview(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: importKey(id ?? ""),
    enabled: Boolean(id),
    queryFn: ({ signal }) => unwrap(api.GET("/v1/imports/{id}", { params: { path: { id: id! } }, signal })),
  });
}

/**
 * Uploads a file, or pasted text, as a multipart form and caches the review it answers with.
 *
 * @returns The mutation; it takes the file, or the text as `{ text }`.
 */
export function useUploadImport() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    /** A file, or pasted text (a Notes or Markdown table) read the same way. */
    mutationFn: (source: File | { text: string }) => {
      const form = new FormData();
      if (source instanceof File) form.append("file", source, source.name);
      else form.append("text", source.text);
      // The typed body only names the field; the serializer sends the real form.
      return unwrap(api.POST("/v1/imports", { body: { file: "" }, bodySerializer: () => form }));
    },
    onSuccess: (review) => {
      queryClient.setQueryData(importKey(review.import.id), review);
      void queryClient.invalidateQueries({ queryKey: [...importsKey, "list"] });
    },
  });
}

/**
 * The query key of an import's edit history.
 *
 * @param id - The import's id.
 * @returns The key.
 */
const editsKey = (id: string) => [...importKey(id), "edits"] as const;
/**
 * Every change to a review's rows runs under this key, so the page can wait for it.
 *
 * @param id - The import's id.
 * @returns The mutation key.
 */
const rowsMutationKey = (id: string) => ["import-rows", id] as const;

/**
 * Stores the review a row change answered with, and marks the history list stale.
 *
 * @param id - The import's id.
 * @returns A function that takes the answer and resolves once the history is refreshed.
 */
function useApplyRowsResult(id: string) {
  const queryClient = useQueryClient();
  return (res: ImportRowsResult) => {
    queryClient.setQueryData(importKey(id), res.review);
    return queryClient.invalidateQueries({ queryKey: editsKey(id), exact: true });
  };
}

/**
 * Sets the given cells on rows during review; the answer carries the review, read again.
 *
 * @param id - The import's id.
 * @returns The mutation; it takes the row lines and the cells to set.
 */
export function useEditImportRows(id: string) {
  const api = useApi();
  const apply = useApplyRowsResult(id);
  return useMutation({
    mutationKey: rowsMutationKey(id),
    mutationFn: (body: Schemas["ImportRowsEdit"]) => unwrap(api.POST("/v1/imports/{id}/rows/edit", { params: { path: { id } }, body })),
    onSuccess: (res) => void apply(res),
  });
}

/** Skip, restore or revert the named rows, or undo or redo the latest step. */
export type ImportRowsAction = { action: "skip" | "restore" | "revert"; lines: number[] } | { action: "undo" | "redo" };

/**
 * Skips, restores or reverts rows, or undoes or redoes the latest step.
 *
 * @param id - The import's id.
 * @returns The mutation; it takes the action, with the row lines where it needs them.
 */
export function useImportRowsAction(id: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  const apply = useApplyRowsResult(id);
  return useMutation({
    mutationKey: rowsMutationKey(id),
    mutationFn: (v: ImportRowsAction) => {
      const params = { path: { id } };
      switch (v.action) {
        case "skip":
          return unwrap(api.POST("/v1/imports/{id}/rows/skip", { params, body: { lines: v.lines } }));
        case "restore":
          return unwrap(api.POST("/v1/imports/{id}/rows/restore", { params, body: { lines: v.lines } }));
        case "revert":
          return unwrap(api.POST("/v1/imports/{id}/rows/revert", { params, body: { lines: v.lines } }));
        case "undo":
          return unwrap(api.POST("/v1/imports/{id}/edits/undo", { params }));
        case "redo":
          return unwrap(api.POST("/v1/imports/{id}/edits/redo", { params }));
      }
    },
    onSuccess: (res) => void apply(res),
    // Another tab may have changed the review; read it again.
    onError: () => void queryClient.invalidateQueries({ queryKey: importKey(id) }),
  });
}

/**
 * Whether a change to the review's rows is on its way.
 *
 * @param id - The import's id.
 * @returns True while one is running.
 */
export function useImportRowsBusy(id: string): boolean {
  return useIsMutating({ mutationKey: rowsMutationKey(id) }) > 0;
}

/**
 * The review's steps, newest first; fetched only while the history is open.
 *
 * @param id - The import's id.
 * @param enabled - Whether the history is open.
 * @returns The query.
 */
export function useImportEdits(id: string, enabled: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: editsKey(id),
    enabled,
    queryFn: ({ signal }) => unwrap(api.GET("/v1/imports/{id}/edits", { params: { path: { id } }, signal })),
  });
}

/**
 * Refreshes everything an import can change: imports, workouts, the library and analytics.
 *
 * @returns A function that resolves once all of it is refreshed.
 */
function useRefreshAfterChange() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      [importsKey, workoutsKey, libKey, analyticsKey].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
}

/**
 * Imports a reviewed file, then refreshes everything it can change.
 *
 * @param id - The import's id.
 * @returns The mutation; it takes the answers given in review.
 */
export function useCommitImport(id: string) {
  const api = useApi();
  const refresh = useRefreshAfterChange();
  return useMutation({
    mutationFn: (body: ImportCommit) => unwrap(api.POST("/v1/imports/{id}/commit", { params: { path: { id } }, body })),
    onSuccess: refresh,
  });
}

/**
 * Undoes an import; `keepExercises` deletes only its workouts.
 *
 * @returns The mutation; it takes the import's `id` and `keepExercises`.
 */
export function useUndoImport() {
  const api = useApi();
  const refresh = useRefreshAfterChange();
  return useMutation({
    mutationFn: (v: { id: string; keepExercises: boolean }) =>
      unwrap(api.POST("/v1/imports/{id}/undo", { params: { path: { id: v.id } }, body: { keep_exercises: v.keepExercises } })),
    onSuccess: refresh,
  });
}

/**
 * What an undo would delete: the counts, and the exercises and other rows the import created.
 *
 * @param id - The import's id; nothing is fetched while it is undefined.
 * @returns The query.
 */
export function useUndoPreview(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: [...importsKey, "undo-preview", id],
    enabled: Boolean(id),
    gcTime: 0, // always fresh: later work can change what is safe to remove
    queryFn: ({ signal }) => unwrap(api.GET("/v1/imports/{id}/undo-preview", { params: { path: { id: id! } }, signal })),
  });
}

/**
 * Cancels a review or removes an undone import.
 *
 * @returns The mutation; it takes the import's id.
 */
export function useDeleteImport() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE("/v1/imports/{id}", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: importsKey }),
  });
}

/**
 * Saves data that has already been fetched (the template, the exports) as a download.
 *
 * @param blob - The file's contents.
 * @param fileName - The name to save it under.
 */
export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Downloads the import template spreadsheet.
 *
 * @returns The mutation; it takes nothing.
 */
export function useDownloadTemplate() {
  const api = useApi();
  return useMutation({
    mutationFn: async () => {
      const blob = await unwrap(api.GET("/v1/imports/template", { parseAs: "blob" }));
      saveBlob(blob as Blob, "plate-pusher-import-template.xlsx");
    },
  });
}
