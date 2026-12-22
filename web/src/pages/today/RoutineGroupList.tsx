import { Play } from "lucide-react";
import { useState } from "react";
import type { Routine, RoutineGroup } from "@/api";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { routineSections } from "./routinePicks";

/**
 * Start from a routine (use case 18), shared by Today and the phone Start sheet: one routine per
 * group, most overdue first, with only the very first row highlighted, and "N more routines" to
 * show the rest of a group.
 *
 * @param props - The routines, their groups, `onStart`, and how the buttons and each routine's
 *   second line look.
 * @returns The list.
 */
export function RoutineGroupList({
  routines,
  groups,
  onStart,
  disabled = false,
  title,
  meta,
  buttonClassName,
}: {
  routines: Routine[];
  groups: RoutineGroup[];
  onStart: (routineId: string) => void;
  disabled?: boolean;
  /** Tooltip on the Start buttons, e.g. why they are disabled. */
  title?: string;
  /** A routine's secondary line, after its group name. */
  meta: (r: Routine) => string;
  /** Extra classes for the Start and expander buttons (the phone sheet makes them 48px). */
  buttonClassName?: string;
}) {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  /**
   * Shows the rest of a group, or hides it.
   *
   * @param key - The group's id, or an empty string for No group.
   */
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const sections = routineSections(routines, groups);
  return (
    <div className="flex flex-col">
      {sections.map((s, si) => {
        const name = s.group?.name ?? "No group";
        const key = s.group?.id ?? "";
        const expanded = open.has(key);
        const rows = expanded ? [s.pick, ...s.rest] : [s.pick];
        return (
          <div key={key} className="flex flex-col border-t first:border-t-0">
            <ul aria-label={name} className="m-0 flex list-none flex-col p-0">
              {rows.map((r) => {
                const first = si === 0 && r === s.pick;
                return (
                  <li key={r.id} className="flex min-h-13 items-center gap-3 py-1.5">
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-sm font-semibold">{r.name}</span>
                      <span className="text-meta text-muted-foreground">
                        {/* The filled Start button already marks it; screen readers still hear it. */}
                        {first && <span className="sr-only">Most overdue · </span>}
                        {[name, meta(r)].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <Button
                      variant={first ? "default" : "outline"}
                      disabled={disabled}
                      title={title}
                      className={buttonClassName}
                      aria-label={`Start ${r.name}`}
                      onClick={() => onStart(r.id)}
                    >
                      <Play aria-hidden /> Start
                    </Button>
                  </li>
                );
              })}
            </ul>
            {s.rest.length > 0 && (
              <Button
                variant="ghost"
                className={cn("-ml-2.5 mb-1.5 self-start px-2.5 text-muted-foreground hover:text-foreground", buttonClassName)}
                aria-expanded={expanded}
                aria-label={expanded ? `Show less of ${name}` : `${s.rest.length} more ${s.rest.length === 1 ? "routine" : "routines"} in ${name}`}
                onClick={() => toggle(key)}
              >
                {expanded ? "Show less" : `${s.rest.length} more ${s.rest.length === 1 ? "routine" : "routines"}`}
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}
