import type { Active, DroppableContainer, Over } from "@dnd-kit/core";
import { createContext } from "react";

/**
 * Where something from outside a list would land: before or after a row (or in a drop zone).
 * `dy` is how far it has been dragged, since dnd-kit only moves a row while it is over its own list.
 */
export type Insert = { overId: string; after: boolean; dy: number } | null;
export const InsertContext = createContext<Insert>(null);

/** What a draggable or droppable carries. A droppable takes only the kinds in `accepts`. */
export type DragData = { kind?: string; accepts?: string[]; name: string };

/**
 * Reads the `DragData` off a dnd-kit item.
 *
 * @param x - The dragged item, or a place it can land.
 * @returns The data, if it carries any.
 */
export const dataOf = (x: Active | Over | DroppableContainer) => x.data.current as DragData | undefined;
/**
 * Which sortable list an item is a row of.
 *
 * @param x - The dragged item, or what it is over.
 * @returns The list's id, or undefined when it isn't a row of one.
 */
export const listOf = (x: Active | Over) => (x.data.current as { sortable?: { containerId: unknown } } | undefined)?.sortable?.containerId;
/**
 * Whether a place takes what is being dragged.
 *
 * @param active - The dragged item.
 * @param over - The place.
 * @returns True when the item's kind is one the place accepts.
 */
export const accepts = (active: Active, over: DroppableContainer) => dataOf(over)?.accepts?.includes(dataOf(active)?.kind ?? "") ?? false;
