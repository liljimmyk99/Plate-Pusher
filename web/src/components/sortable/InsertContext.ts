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

export const dataOf = (x: Active | Over | DroppableContainer) => x.data.current as DragData | undefined;
export const listOf = (x: Active | Over) => (x.data.current as { sortable?: { containerId: unknown } } | undefined)?.sortable?.containerId;
export const accepts = (active: Active, over: DroppableContainer) => dataOf(over)?.accepts?.includes(dataOf(active)?.kind ?? "") ?? false;
