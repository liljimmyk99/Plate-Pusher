import { useId } from "react";
import type { RoutineGroup } from "@/api";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const NONE = "__none__";

/**
 * The Group field: a routine group or No group.
 *
 * @param props - The groups, the chosen one's id (null for No group) and `onChange`.
 * @returns The field.
 */
export function GroupSelect({ groups, value, onChange }: { groups: RoutineGroup[]; value: string | null; onChange: (id: string | null) => void }) {
  const id = useId();
  return (
    <div className="flex max-w-xs flex-col gap-1.5">
      <Label htmlFor={id}>
        Group
      </Label>
      <Select value={value ?? NONE} onValueChange={(v) => onChange(v === NONE ? null : v)}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {groups.map((g) => (
            <SelectItem key={g.id} value={g.id}>
              {g.name}
            </SelectItem>
          ))}
          <SelectItem value={NONE}>No group</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}
