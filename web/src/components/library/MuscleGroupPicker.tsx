import { Check, Plus } from "lucide-react";
import { useId } from "react";
import type { MuscleGroup } from "@/api";
import { Chip } from "./Chip";

/**
 * Muscle groups as multi-select chips, all equal (no primary): every set counts toward each group
 * picked. Deprecated groups are offered only when already chosen.
 *
 * @param props - Every muscle group, the picked ids and `onChange`.
 * @returns The picker.
 */
export function MuscleGroupPicker({
  groups,
  value,
  onChange,
}: {
  groups: MuscleGroup[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const id = useId();
  const visible = groups.filter((g) => !g.deprecated || value.includes(g.id));
  /**
   * Picks a group, or drops it when it is picked.
   *
   * @param gid - The muscle group's id.
   */
  const toggle = (gid: string) => onChange(value.includes(gid) ? value.filter((x) => x !== gid) : [...value, gid]);
  return (
    <div className="flex flex-col gap-1.5">
      <span id={`${id}-label`} className="text-sm font-semibold">
        Muscle groups · pick one or more
      </span>
      <div role="group" aria-labelledby={`${id}-label`} className="flex flex-wrap gap-2">
        {visible.map((g) => {
          const on = value.includes(g.id);
          const Mark = on ? Check : Plus;
          return (
            <Chip key={g.id} selected={on} aria-pressed={on} onClick={() => toggle(g.id)}>
              <Mark aria-hidden className="size-3.5" />
              {g.name}
            </Chip>
          );
        })}
      </div>
      <p className="m-0 text-meta text-muted-foreground">
        {value.length ? "All equal. Every set counts toward each group you pick." : "Pick at least one."}
      </p>
    </div>
  );
}
