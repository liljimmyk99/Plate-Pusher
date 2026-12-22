import { useCallback, useRef, useState } from "react";
import { errorMessage, newClientId, useDeleteSet, useLogSet, type LoggedSet, type Variant, type WorkoutEntry } from "@/api";
import {
  dropSegment,
  followSegments,
  initialRows,
  newRowKey,
  planSegments,
  rowToSegments,
  setToSegments,
  type DraftRow,
  type DraftSegment,
} from "@/lib/logging";
import { toast } from "@/lib/toast";

/** The draft rows of one variant in one entry, and what can be done with them. */
export type Drafts = {
  rows: DraftRow[];
  change: (rowKey: string, segments: DraftSegment[]) => void;
  done: (row: DraftRow) => void;
  undo: (set: LoggedSet) => void;
  addSet: () => void;
  removeSet: () => void;
  addDrop: () => void;
  removeSegment: (rowKey: string, index: number) => void;
};

/**
 * Draft set rows for every entry of a workout, kept in memory while the screen is open (never in
 * storage: web/AGENTS.md "Online-only"). Rows start from the variant's scheme and target; each Done
 * saves at once with a client id, so a retry after a failed save never logs the set twice.
 *
 * @param workoutId - The workout's id.
 * @param weightStep - How much lighter an added drop starts, in hundredths of a pound.
 * @returns A function that gives the drafts of one variant in one entry.
 */
export function useDraftStore(workoutId: string, weightStep: number) {
  const [store, setStore] = useState<Record<string, DraftRow[]>>({});
  // The first rows of each variant, made once so their keys stay stable
  // between the render that shows them and the update that changes them.
  const initial = useRef<Record<string, DraftRow[]>>({});
  const logSet = useLogSet();
  const deleteSet = useDeleteSet();

  /**
   * The drafts of one variant in one entry.
   *
   * @param entry - The entry.
   * @param variant - The variant.
   * @param opts - The `round`, for a superset member.
   * @returns The rows and their actions.
   */
  const drafts = useCallback(
    (entry: WorkoutEntry, variant: Variant, opts: { round?: number } = {}): Drafts => {
      // A superset member is drafted one round at a time: one row per round.
      const round = opts.round;
      const key = round ? `${entry.id}:${variant.id}:r${round}` : `${entry.id}:${variant.id}`;
      const logged = entry.sets.filter((s) => s.variant_id === variant.id && (!round || s.round_number === round));
      /**
       * The variant's first rows, made only once.
       *
       * @returns The rows.
       */
      const first = () =>
        (initial.current[key] ??= round
          ? logged.length
            ? []
            : [{ key: newRowKey(), segments: planSegments(variant), status: "pending" as const }]
          : initialRows(variant, logged.length));
      const rows = store[key] ?? first();
      /**
       * Changes the rows.
       *
       * @param fn - Gets the rows now and gives the new ones.
       */
      const update = (fn: (rows: DraftRow[]) => DraftRow[]) => setStore((prev) => ({ ...prev, [key]: fn(prev[key] ?? first()) }));
      /**
       * Changes one row.
       *
       * @param rowKey - The row's key.
       * @param p - What to change.
       */
      const patch = (rowKey: string, p: Partial<DraftRow>) => update((rs) => rs.map((r) => (r.key === rowKey ? { ...r, ...p } : r)));

      return {
        rows,
        /**
         * Stores what was typed in a row, and clears its error.
         *
         * @param rowKey - The row's key.
         * @param segments - Its segments now.
         */
        change: (rowKey, segments) => patch(rowKey, { segments, edited: true, status: "pending", error: undefined }),
        /**
         * Saves a row as a logged set.
         *
         * @param row - The row.
         */
        done: (row) => {
          const segments = rowToSegments(row, variant);
          if (typeof segments === "string") return patch(row.key, { status: "failed", error: segments });
          const clientId = row.clientId ?? newClientId();
          patch(row.key, { status: "saving", clientId, error: undefined });
          // mutateAsync, not mutate: each Done gets its own outcome even when
          // several sets are saving at once.
          logSet
            .mutateAsync({
              workoutId,
              entryId: entry.id,
              body: {
                client_id: clientId,
                segments,
                ...(round ? { variant_id: variant.id, round_number: round } : {}),
              },
            })
            .then(
              // The saved set now shows as logged; rows not touched yet follow what was done.
              () => update((rs) => rs.filter((r) => r.key !== row.key).map((r) => (r.edited ? r : { ...r, segments: followSegments(row.segments, r.segments) }))),
              (err) => patch(row.key, { status: "failed", error: errorMessage(err) }),
            );
        },
        /**
         * Takes back a logged set: it is deleted and becomes a row again.
         *
         * @param set - The logged set.
         */
        undo: (set) =>
          void deleteSet.mutateAsync({ workoutId, entryId: entry.id, setId: set.id }).then(
            () => update((rs) => [{ key: newRowKey(), segments: setToSegments(set), status: "pending", edited: true }, ...rs]),
            (err) => toast.error(`Couldn't undo that set: ${errorMessage(err)}`), // it stays logged, as shown
          ),
        /** Adds a row like the last one. */
        addSet: () =>
          update((rs) => [
            ...rs,
            { key: newRowKey(), segments: rs.at(-1)?.segments ?? (logged.at(-1) ? setToSegments(logged.at(-1)!) : planSegments(variant)), status: "pending" },
          ]),
        /** Removes the last row. */
        removeSet: () => update((rs) => rs.slice(0, -1)),
        /** Adds a lighter step to the first row that isn't being saved. */
        addDrop: () =>
          update((rs) => {
            const i = rs.findIndex((r) => r.status !== "saving");
            if (i < 0) return rs;
            const r = rs[i];
            const next = [...r.segments, dropSegment(r.segments.at(-1)!, weightStep)];
            return rs.map((x, j) => (j === i ? { ...r, segments: next, edited: true } : x));
          }),
        /**
         * Removes a step from a row.
         *
         * @param rowKey - The row's key.
         * @param index - The step's index.
         */
        removeSegment: (rowKey, index) =>
          update((rs) => rs.map((r) => (r.key === rowKey ? { ...r, segments: r.segments.filter((_, j) => j !== index), edited: true } : r))),
      };
    },
    [store, logSet, deleteSet, workoutId, weightStep],
  );
  return drafts;
}
