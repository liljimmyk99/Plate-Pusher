import { useDraggable } from "@dnd-kit/core";
import { ChevronDown, GripVertical } from "lucide-react";
import { useMemo, useState, type ComponentProps } from "react";
import { useExercises, useMuscleGroups, type Exercise } from "@/api";
import { Chip, ChipRow } from "@/components/library/Chip";
import { SectionLabel } from "@/components/SectionLabel";
import type { DragData } from "@/components/sortable/InsertContext";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * An exercise's variations that aren't archived.
 *
 * @param e - The exercise.
 * @returns The variations.
 */
const activeVariations = (e: Exercise) => e.variations.filter((v) => !v.archived);

/**
 * An exercise with one variation is a plain exercise: no count (web/AGENTS.md).
 *
 * @param props - The exercise.
 * @returns The count, or nothing.
 */
function VariationCount({ exercise }: { exercise: Exercise }) {
  const n = activeVariations(exercise).length;
  return n > 1 && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{n} variations</span>;
}

const rowClass =
  "flex min-h-12 items-center justify-between gap-2 rounded-lg bg-muted px-3 text-left text-sm font-medium transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/35 focus-visible:outline-none";

/**
 * Drags into a routine by mouse, or by its grip on a touch screen (the rest scrolls). A click or
 * Enter works too, so no keyboard drag.
 *
 * @param props - The draggable's id, the name shown while dragging, and any button props.
 * @returns The row.
 */
function DragRow({ id, name, className, children, ...props }: { id: string; name: string } & ComponentProps<"button">) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id, data: { kind: "exercise", name } satisfies DragData });
  return (
    <button
      ref={setNodeRef}
      type="button"
      onPointerDown={listeners?.onPointerDown as React.PointerEventHandler | undefined}
      className={cn(rowClass, "cursor-grab justify-start pl-1", isDragging && "opacity-50", className)}
      {...props}
    >
      <span className="flex size-9 shrink-0 touch-none items-center justify-center text-muted-foreground">
        <GripVertical aria-hidden className="size-4" />
      </span>
      {children}
    </button>
  );
}

/**
 * One exercise in the panel. With several variations, a click opens them and each drags or picks on
 * its own; dragging the exercise itself asks which one.
 *
 * @param props - The exercise, the muscle group it is listed under, and `onPick`.
 * @returns The row, and its variations while open.
 */
function DraggableExercise({ exercise, groupId, onPick }: { exercise: Exercise; groupId: string; onPick: OnPick }) {
  const [open, setOpen] = useState(false);
  const variations = activeVariations(exercise);
  const many = variations.length > 1;
  // Listed under each of its muscle groups, so the exercise id alone isn't unique.
  const id = `${groupId}:${exercise.id}`;
  return (
    <>
      <DragRow id={id} name={exercise.name} aria-expanded={many ? open : undefined} onClick={() => (many ? setOpen(!open) : onPick(exercise))}>
        <span className="min-w-0 flex-1">{exercise.name}</span>
        <VariationCount exercise={exercise} />
        {many && <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} />}
      </DragRow>
      {many && open && (
        <div role="group" aria-label={`${exercise.name} variations`} className="mb-2 ml-5 flex flex-col gap-1 border-l pl-3">
          {variations.map((v) => (
            <DragRow key={v.id} id={`${id}:${v.id}`} name={v.display_name} className="min-h-11 bg-transparent" onClick={() => onPick(exercise, v.id)}>
              <span className="min-w-0 flex-1">{v.name}</span>
            </DragRow>
          ))}
        </div>
      )}
    </>
  );
}

type OnPick = (e: Exercise, variationId?: string) => void;

/**
 * The exercise library to pick from: search, muscle-group chips and the list. `draggable` rows need
 * a `DragArea` around them.
 *
 * @param props - The search text, `onPick`, and whether the rows drag.
 * @returns The search box, chips and list.
 */
export function ExerciseList({
  query,
  onQuery,
  onPick,
  draggable = false,
  className,
}: {
  query: string;
  onQuery: (q: string) => void;
  /** With a variation only when one was chosen in the list (`draggable`). */
  onPick: OnPick;
  draggable?: boolean;
  /** The scrolling list's height. */
  className: string;
}) {
  const exercises = useExercises();
  const groups = useMuscleGroups();
  const [group, setGroup] = useState<string | null>(null);

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (exercises.data ?? []).filter(
      (e) => (!q || e.name.toLowerCase().includes(q)) && (!group || e.muscle_group_ids.includes(group)),
    );
    return (groups.data ?? []).map((g) => ({ g, items: list.filter((e) => e.muscle_group_ids.includes(g.id)) })).filter((s) => s.items.length);
  }, [exercises.data, groups.data, query, group]);

  return (
    <>
      <Input type="search" className="shrink-0" aria-label="Search exercises" placeholder="Search exercises" value={query} onChange={(e) => onQuery(e.target.value)} autoFocus={!draggable} />
      <ChipRow role="group" aria-label="Filter by muscle group">
        <Chip selected={group === null} aria-pressed={group === null} onClick={() => setGroup(null)}>
          All
        </Chip>
        {(groups.data ?? []).map((g) => (
          <Chip key={g.id} selected={group === g.id} aria-pressed={group === g.id} onClick={() => setGroup(g.id)}>
            {g.name}
          </Chip>
        ))}
      </ChipRow>
      <div className={cn("flex flex-col gap-3 overflow-y-auto", className)}>
        {sections.map(({ g, items }) => (
          <div key={g.id} className="flex flex-col gap-1">
            <SectionLabel className="px-1 pt-1">{g.name}</SectionLabel>
            {items.map((e) =>
              draggable ? (
                <DraggableExercise key={e.id} exercise={e} groupId={g.id} onPick={onPick} />
              ) : (
                <button key={e.id} type="button" onClick={() => onPick(e)} className={rowClass}>
                  <span>{e.name}</span>
                  <VariationCount exercise={e} />
                </button>
              ),
            )}
          </div>
        ))}
        {exercises.isSuccess && sections.length === 0 && <p className="m-0 text-sm text-muted-foreground">No exercises match</p>}
      </div>
    </>
  );
}
