import { Star } from "lucide-react";
import { useId } from "react";
import type { MuscleGroup } from "@/api";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Chip } from "./Chip";

export interface GroupChoice {
  primary: string | null;
  secondary: string[];
}

/**
 * Muscle groups as multi-select chips with one primary (★), chosen in the
 * Primary select. The first chip picked becomes the primary; removing the
 * primary promotes the next one. Deprecated groups are offered only when the
 * exercise already has them.
 */
export function MuscleGroupPicker({
  groups,
  value,
  onChange,
}: {
  groups: MuscleGroup[];
  value: GroupChoice;
  onChange: (v: GroupChoice) => void;
}) {
  const id = useId();
  const chosen = [value.primary, ...value.secondary].filter((g): g is string => Boolean(g));
  const visible = groups.filter((g) => !g.deprecated || chosen.includes(g.id));
  const toggle = (gid: string) => {
    if (chosen.includes(gid)) {
      const rest = chosen.filter((x) => x !== gid);
      onChange(value.primary === gid ? { primary: rest[0] ?? null, secondary: rest.slice(1) } : { ...value, secondary: rest.filter((x) => x !== value.primary) });
    } else if (!value.primary) {
      onChange({ primary: gid, secondary: value.secondary });
    } else {
      onChange({ ...value, secondary: [...value.secondary, gid] });
    }
  };
  const name = (gid: string) => groups.find((g) => g.id === gid)?.name ?? "";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span id={`${id}-label`} className="text-sm font-semibold">
          Muscle groups · pick one or more
        </span>
        <div role="group" aria-labelledby={`${id}-label`} className="flex flex-wrap gap-2">
          {visible.map((g) => (
            <Chip key={g.id} selected={chosen.includes(g.id)} aria-pressed={chosen.includes(g.id)} onClick={() => toggle(g.id)}>
              {value.primary === g.id && <Star aria-hidden className="size-3.5 fill-current text-primary" />}
              {g.name}
            </Chip>
          ))}
        </div>
      </div>
      {chosen.length > 1 && value.primary && (
        <div className="flex max-w-xs flex-col gap-1.5">
          <label htmlFor={`${id}-primary`} className="text-sm font-semibold">
            Primary
          </label>
          <Select
            value={value.primary}
            onValueChange={(p) => onChange({ primary: p, secondary: chosen.filter((x) => x !== p) })}
          >
            <SelectTrigger id={`${id}-primary`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {chosen.map((gid) => (
                <SelectItem key={gid} value={gid}>
                  {name(gid)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <p className="m-0 text-[13px] text-muted-foreground">Only the primary group counts for volume and streaks.</p>
    </div>
  );
}
