import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DndContextProps,
  type DragMoveEvent,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { GripVertical, MoreHorizontal } from "lucide-react";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { accepts, dataOf, InsertContext, listOf, type Insert } from "./InsertContext";

/**
 * Finds what is being dragged over: the nearest place, by its centre, among those that take it.
 *
 * @param args - dnd-kit's rectangles and pointer position.
 * @returns The collisions, nearest first.
 */
const collision: CollisionDetection = (args) => {
  const { active, pointerCoordinates: p, droppableRects } = args;
  const outsider = listOf(active) === undefined;
  return closestCenter({
    ...args,
    droppableContainers: args.droppableContainers.filter((c) => {
      if (!accepts(active, c)) return false;
      // Something from outside any list only lands once the pointer is over the list's column.
      const r = droppableRects.get(c.id);
      return !outsider || !p || (!!r && p.x >= r.left && p.x <= r.right);
    }),
  });
};

/**
 * Arrow keys step only through places the dragged row can go.
 *
 * @param event - The key press.
 * @param args - dnd-kit's sensor arguments.
 * @returns Where to move to, or undefined to stay.
 */
const keyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
  const { active, droppableContainers: all } = args.context;
  const droppableContainers = {
    /**
     * Looks up any droppable, as dnd-kit's own map does.
     *
     * @param id - The droppable's id.
     * @returns The droppable, if there is one.
     */
    get: (id: string) => all.get(id),
    /**
     * The droppables arrow keys may step to.
     *
     * @returns Those that take the dragged row.
     */
    getEnabled: () => all.getEnabled().filter((c) => active && accepts(active, c)),
  } as unknown as typeof all;
  return sortableKeyboardCoordinates(event, { ...args, context: { ...args.context, droppableContainers } });
};

/**
 * An item's name for screen readers.
 *
 * @param x - The dragged item, or a place it can land.
 * @returns Its name, or "item".
 */
const nameOf = (x: Parameters<typeof dataOf>[0]) => dataOf(x)?.name ?? "item";
const announcements: Announcements = {
  /**
   * Says what was picked up.
   *
   * @param event - The dragged item.
   * @returns The announcement.
   */
  onDragStart: ({ active }) => `Picked up ${nameOf(active)}.`,
  /**
   * Says what the item is over.
   *
   * @param event - The dragged item, and what it is over.
   * @returns The announcement.
   */
  onDragOver: ({ active, over }) => (over ? `${nameOf(active)} is over ${nameOf(over)}.` : `${nameOf(active)} is not over a place it can go.`),
  /**
   * Says where the item landed.
   *
   * @param event - The dragged item, and what it was dropped on.
   * @returns The announcement.
   */
  onDragEnd: ({ active, over }) => (over ? `${nameOf(active)} was dropped at ${nameOf(over)}.` : `${nameOf(active)} was put back.`),
  /**
   * Says the item went back.
   *
   * @param event - The dragged item.
   * @returns The announcement.
   */
  onDragCancel: ({ active }) => `${nameOf(active)} was put back.`,
};
const screenReaderInstructions = {
  draggable: "To move this, press Space, use the arrow keys, then press Space again to drop it or Escape to put it back.",
};

export type Drop = { id: string; overId: string; after: boolean; sameList: boolean };

/**
 * Where an item from outside the list it is over would land: after a row once its middle passes the
 * row's.
 *
 * @param event - The dragged item, what it is over, and how far it has moved.
 * @returns The insertion point, or null when it is over nothing or its own list.
 */
function insertAt({ active, over, delta }: Pick<DragMoveEvent, "active" | "over" | "delta">): Insert {
  if (!over || (listOf(active) !== undefined && listOf(active) === listOf(over))) return null;
  const r = active.rect.current.translated;
  return { overId: String(over.id), after: !!r && r.top + r.height / 2 > over.rect.top + over.rect.height / 2, dy: delta.y };
}

/**
 * The drag surface: sensors, announcements and the insertion point. Use `SortableList` unless a
 * page has several lists.
 *
 * @param props - `onDrop`, the lists as `children`, and optional callbacks; `onDragCancel` runs
 *   at the end of every drag, dropped or not.
 * @returns The drag context.
 */
export function DragArea({ onDrop, children, onDragStart, onDragCancel }: { onDrop: (d: Drop) => void } & Pick<DndContextProps, "children" | "onDragStart" | "onDragCancel">) {
  const [insert, setInsert] = useState<Insert>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: keyboardCoordinates }),
  );
  /**
   * Moves the insertion line as the drag moves.
   *
   * @param e - The drag event.
   */
  const track = (e: Pick<DragMoveEvent, "active" | "over" | "delta">) => setInsert(insertAt(e));
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      accessibility={{ announcements, screenReaderInstructions }}
      onDragStart={onDragStart}
      onDragMove={track}
      onDragOver={track}
      onDragCancel={(e) => {
        setInsert(null);
        onDragCancel?.(e);
      }}
      onDragEnd={(e) => {
        setInsert(null);
        const at = insertAt(e);
        if (e.over) onDrop({ id: String(e.active.id), overId: String(e.over.id), after: at?.after ?? false, sameList: at === null });
        // Every end of a drag, dropped or not, so callers clear their state in one place.
        onDragCancel?.(e);
      }}
    >
      <InsertContext value={insert}>{children}</InsertContext>
    </DndContext>
  );
}

/**
 * The rows of one list, inside a `DragArea`.
 *
 * @param props - The row ids in order, and the rows as `children`.
 * @returns The sortable context.
 */
export function SortableRows({ ids, disabled, children }: { ids: string[]; disabled?: boolean; children: ReactNode }) {
  return (
    <SortableContext items={ids} strategy={verticalListSortingStrategy} disabled={disabled}>
      {children}
    </SortableContext>
  );
}

/**
 * One list that reorders itself.
 *
 * @param props - The row ids in order, `onMove`, and the rows as `children`.
 * @returns The drag area and its rows.
 */
export function SortableList({ ids, disabled, onMove, children }: { ids: string[]; disabled?: boolean; onMove: (id: string, overId: string) => void; children: ReactNode }) {
  return (
    <DragArea onDrop={(d) => d.id !== d.overId && onMove(d.id, d.overId)}>
      <SortableRows ids={ids} disabled={disabled}>
        {children}
      </SortableRows>
    </DragArea>
  );
}

const line = "before:absolute before:inset-x-0 before:z-10 before:h-1 before:rounded-full before:bg-primary before:content-['']";

type HandleProps = Pick<ReturnType<typeof useSortable>, "attributes" | "listeners"> & { setRef: (el: HTMLElement | null) => void; dragging: boolean };
const HandleContext = createContext<HandleProps | null>(null);

/**
 * The grip a row is dragged by. It works only inside a `SortableRow`, which wires it up.
 *
 * @param props - The row's name, for its label.
 * @returns The button.
 */
function DragHandle({ name }: { name: string }) {
  const { attributes, listeners, setRef, dragging } = useContext(HandleContext)!;
  return (
    <Button
      ref={setRef}
      {...attributes}
      {...listeners}
      type="button"
      variant="ghost"
      size="icon"
      aria-label={`Drag ${name}`}
      data-dragging={dragging || undefined}
      className="cursor-grab touch-none text-muted-foreground active:cursor-grabbing"
    >
      <GripVertical aria-hidden />
    </Button>
  );
}

/**
 * A row that moves by its handle, which `children` places. `accepts` lists the other kinds that can
 * land beside it.
 *
 * @param props - The row's id and name, and `children`, which gets the handle to place.
 * @returns The row.
 */
export function SortableRow({
  id,
  name,
  kind = "row",
  accepts: also = [],
  as: Tag = "li",
  className,
  children,
  ...props
}: {
  id: string;
  name: string;
  kind?: string;
  accepts?: string[];
  as?: "li" | "div" | "section";
  children: (handle: ReactNode) => ReactNode;
} & { className?: string; "aria-label"?: string }) {
  const s = useSortable({ id, data: { kind, accepts: [kind, ...also], name } });
  const insert = useContext(InsertContext);
  const at = insert?.overId === id ? insert : null;
  const y = s.transform?.y ?? (s.isDragging && insert ? insert.dy : null);
  return (
    <HandleContext value={{ attributes: s.attributes, listeners: s.listeners, setRef: s.setActivatorNodeRef, dragging: s.isDragging }}>
      <Tag
        ref={(el: HTMLElement | null) => s.setNodeRef(el)}
        // Vertical lists: only y, so a row can't be pulled out sideways.
        style={{ transform: y === null ? undefined : `translate3d(0, ${y}px, 0)`, transition: s.transition }}
        className={cn("relative motion-reduce:transition-none!", s.isDragging && "z-20 opacity-80", at && line, at && (at.after ? "before:-bottom-1.5" : "before:-top-1.5"), className)}
        {...props}
      >
        {children(<DragHandle name={name} />)}
      </Tag>
    </HandleContext>
  );
}

/**
 * A place to drop when a list has no rows.
 *
 * @param props - Its id and name, the kinds it accepts, and what it holds as `children`.
 * @returns The drop zone.
 */
export function DropZone({ id, name, accepts: kinds, className, children }: { id: string; name: string; accepts: string[]; className?: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id, data: { accepts: kinds, name } });
  return (
    <div ref={setNodeRef} className={cn("rounded-xl", isOver && "ring-2 ring-primary", className)}>
      {children}
    </div>
  );
}

type MoveProps = { ids: string[]; id: string; onMove: (id: string, overId: string) => void; disabled?: boolean };

/**
 * Move to top, up, down and to bottom, for reordering without dragging. `ids` are the rows on
 * screen.
 *
 * @param props - The rows on screen, this row's id, and `onMove`.
 * @returns The four menu items.
 */
export function MoveMenuItems({ ids, id, onMove, disabled }: MoveProps) {
  const i = ids.indexOf(id);
  const last = ids.length - 1;
  /**
   * One menu item.
   *
   * @param label - Its text.
   * @param to - The index to move to.
   * @param off - Whether the row is already there.
   * @returns The item.
   */
  const item = (label: string, to: number, off: boolean) => (
    <DropdownMenuItem disabled={disabled || off} onSelect={() => onMove(id, ids[to])}>
      {label}
    </DropdownMenuItem>
  );
  return (
    <>
      {item("Move to top", 0, i <= 0)}
      {item("Move up", i - 1, i <= 0)}
      {item("Move down", i + 1, i >= last)}
      {item("Move to bottom", last, i >= last)}
    </>
  );
}

/**
 * The ⋯ menu of a row whose only actions are moves.
 *
 * @param props - The row's name, and what `MoveMenuItems` takes.
 * @returns The menu and its button.
 */
export function MoveMenu({ name, ...move }: MoveProps & { name: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="icon" variant="ghost" aria-label={`Move ${name}`}>
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <MoveMenuItems {...move} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
