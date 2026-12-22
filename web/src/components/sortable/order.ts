import { arrayMove } from "@dnd-kit/sortable";
import { useState } from "react";

/**
 * `ids` with `id` moved to where `overId` is. By id, so hidden rows in between keep their place in
 * the full list.
 *
 * @param ids - The full list.
 * @param id - The id to move.
 * @param overId - The id whose place it takes.
 * @returns The new list, or `ids` itself when either isn't in it.
 */
export function moveId(ids: string[], id: string, overId: string): string[] {
  const from = ids.indexOf(id);
  const to = ids.indexOf(overId);
  return from < 0 || to < 0 ? ids : arrayMove(ids, from, to);
}

/**
 * `ids` with `id` (new, or from elsewhere) placed before or after `overId`, or last without one.
 *
 * @param ids - The list.
 * @param id - The id to place.
 * @param overId - The id to put it beside, or null for last.
 * @param after - Whether it goes after `overId` rather than before.
 * @returns The new list.
 */
export function insertId(ids: string[], id: string, overId: string | null, after: boolean): string[] {
  const rest = ids.filter((x) => x !== id);
  const at = overId === null ? -1 : rest.indexOf(overId);
  return at < 0 ? [...rest, id] : rest.toSpliced(after ? at + 1 : at, 0, id);
}

/**
 * `items` sorted into the order of `ids`.
 *
 * @param items - The items to sort.
 * @param ids - The ids in the wanted order.
 * @param idOf - Reads an item's id.
 * @returns A sorted copy.
 */
export function inOrder<T>(items: T[], ids: string[], idOf: (item: T) => string): T[] {
  return [...items].sort((a, b) => ids.indexOf(idOf(a)) - ids.indexOf(idOf(b)));
}

/**
 * A list that saves on drop: shows the new order at once and drops back to the server's when the
 * save settles (refreshed if it worked, unchanged if not). `save` must call `settled` when it is
 * done, after any refetch.
 *
 * @param ids - The order from the server.
 * @param save - Saves a new order.
 * @returns The order to show, whether a save is running, and `move`.
 */
export function useSavedOrder(ids: string[], save: (ids: string[], settled: () => void) => void) {
  const [pending, setPending] = useState<string[] | null>(null);
  const order = pending ?? ids;
  return {
    order,
    saving: pending !== null,
    /**
     * Moves a row and saves the new order. Does nothing while a save is running or when nothing
     * changes.
     *
     * @param id - The row to move.
     * @param overId - The row whose place it takes.
     */
    move: (id: string, overId: string) => {
      const next = moveId(order, id, overId);
      if (pending || next.every((x, i) => x === order[i])) return;
      setPending(next);
      save(next, () => setPending(null));
    },
  };
}
