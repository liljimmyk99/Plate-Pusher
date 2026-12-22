import { useDraggable } from "@dnd-kit/core";
import { GripVertical } from "lucide-react";
import { useMemo, useState } from "react";
import { useExercises, useMuscleGroups, type Exercise } from "@/api";
import { Chip, ChipRow } from "@/components/library/Chip";
import { SectionLabel } from "@/components/SectionLabel";
import type { DragData } from "@/components/sortable/InsertContext";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

function variationCount(e: Exercise): string {
  const n = e.variations.filter((v) => !v.archived).length;
  return `${n} ${n === 1 ? "variation" : "variations"}`;
}

type RowProps = { exercise: Exercise; onPick: (e: Exercise) => void };
const rowClass =
  "flex min-h-12 items-center justify-between gap-2 rounded-lg bg-muted px-3 text-left text-sm font-medium hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/35 focus-visible:outline-none";

function Row({ exercise, onPick }: RowProps) {
  return (
    <button type="button" onClick={() => onPick(exercise)} className={rowClass}>
      <span>{exercise.name}</span>
      <span className="text-xs text-muted-foreground">{variationCount(exercise)}</span>
    </button>
  );
}

/** Drags into a routine by mouse, or by its grip on a touch screen (the rest scrolls). A click or Enter picks it, so no keyboard drag. */
function DraggableRow({ exercise, onPick, groupId }: RowProps & { groupId: string }) {
  // Listed under each of its muscle groups, so the exercise id alone isn't unique.
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: `${groupId}:${exercise.id}`,
    data: { kind: "exercise", name: exercise.name } satisfies DragData,
  });
  return (
    <button
      ref={setNodeRef}
      type="button"
      onPointerDown={listeners?.onPointerDown as React.PointerEventHandler | undefined}
      onClick={() => onPick(exercise)}
      className={cn(rowClass, "cursor-grab justify-start pl-1", isDragging && "opacity-50")}
    >
      <span className="flex size-9 touch-none items-center justify-center text-muted-foreground">
        <GripVertical aria-hidden className="size-4" />
      </span>
      <span className="min-w-0 flex-1">{exercise.name}</span>
      <span className="text-xs text-muted-foreground">{variationCount(exercise)}</span>
    </button>
  );
}

/** The exercise library to pick from: search, muscle-group chips and the list. `draggable` rows need a `DragArea` around them. */
export function ExerciseList({
  query,
  onQuery,
  onPick,
  draggable = false,
  className,
}: {
  query: string;
  onQuery: (q: string) => void;
  onPick: (e: Exercise) => void;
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
      <Input type="search" aria-label="Search exercises" placeholder="Search exercises" value={query} onChange={(e) => onQuery(e.target.value)} autoFocus={!draggable} />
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
              draggable ? <DraggableRow key={e.id} exercise={e} groupId={g.id} onPick={onPick} /> : <Row key={e.id} exercise={e} onPick={onPick} />,
            )}
          </div>
        ))}
        {exercises.isSuccess && sections.length === 0 && <p className="m-0 text-sm text-muted-foreground">No exercises match</p>}
      </div>
    </>
  );
}
