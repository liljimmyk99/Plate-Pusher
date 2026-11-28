import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { useState } from "react";
import { errorMessage, unwrap, useLibMutation, useMuscleGroups, type MuscleGroup } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Muscle groups: add, rename, reorder, deprecate and restore; delete only
 * unused ones. Deprecated groups are hidden from pickers but kept on
 * exercises, history and analytics.
 */
export function MuscleGroupsSection() {
  const groups = useMuscleGroups(true);
  const [adding, setAdding] = useState<string | null>(null);
  const add = useLibMutation((api, name: string) => unwrap(api.POST("/v1/muscle-groups", { body: { name } })));
  const list = groups.data ?? [];
  return (
    <SectionCard
      title="Muscle groups"
      description="Rename or reorder. Deprecated groups are hidden from pickers but kept in history and analytics."
      action={
        adding === null && (
          <Button variant="outline" onClick={() => setAdding("")}>
            <Plus aria-hidden /> Add group
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-2">
        {adding !== null && (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (adding.trim()) add.mutate(adding.trim(), { onSuccess: () => setAdding(null) });
            }}
          >
            <Input aria-label="New muscle group" value={adding} maxLength={80} onChange={(e) => setAdding(e.target.value)} className="max-w-xs" autoFocus />
            <Button type="submit" disabled={!adding.trim() || add.isPending}>
              Add
            </Button>
            <Button type="button" variant="ghost" onClick={() => setAdding(null)}>
              Cancel
            </Button>
            {add.isError && <ErrorAlert>{errorMessage(add.error)}</ErrorAlert>}
          </form>
        )}
        {groups.isPending ? (
          <LoadingSection label="muscle groups" />
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {list.map((g, i) => (
              <GroupRow key={g.id} group={g} all={list} index={i} />
            ))}
          </ul>
        )}
      </div>
    </SectionCard>
  );
}

function GroupRow({ group, all, index }: { group: MuscleGroup; all: MuscleGroup[]; index: number }) {
  const [name, setName] = useState<string | null>(null);
  const rename = useLibMutation((api, n: string) => unwrap(api.PATCH("/v1/muscle-groups/{id}", { params: { path: { id: group.id } }, body: { name: n } })));
  const toggle = useLibMutation((api) =>
    unwrap(api.POST(group.deprecated ? "/v1/muscle-groups/{id}/restore" : "/v1/muscle-groups/{id}/deprecate", { params: { path: { id: group.id } } })),
  );
  const remove = useLibMutation((api) => unwrap(api.DELETE("/v1/muscle-groups/{id}", { params: { path: { id: group.id } } })));
  const move = useLibMutation((api, d: -1 | 1) => {
    const ids = all.map((g) => g.id);
    [ids[index], ids[index + d]] = [ids[index + d], ids[index]];
    return unwrap(api.PUT("/v1/muscle-groups/order", { body: { ids } }));
  });
  const err = rename.error ?? toggle.error ?? remove.error ?? move.error;
  return (
    <li aria-label={group.name} className={cn("flex flex-col gap-2 rounded-lg border bg-background px-3 py-2", group.deprecated && "opacity-70")}>
      {name !== null ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) rename.mutate(name.trim(), { onSuccess: () => setName(null) });
          }}
        >
          <Input aria-label={`New name for ${group.name}`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className="max-w-xs" autoFocus />
          <Button type="submit" size="sm" disabled={!name.trim()}>
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setName(null)}>
            Cancel
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-1">
          <span className="font-medium">{group.name}</span>
          <span className="ml-1 text-[13px] text-muted-foreground tabular-nums">{`${group.exercise_count} ${group.exercise_count === 1 ? "exercise" : "exercises"}`}</span>
          {group.deprecated && <Badge variant="archived" className="ml-1">Deprecated</Badge>}
          <span className="flex-1" />
          <Button size="icon-sm" variant="ghost" aria-label={`Move ${group.name} up`} disabled={index === 0} onClick={() => move.mutate(-1)}>
            <ArrowUp aria-hidden />
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label={`Move ${group.name} down`} disabled={index === all.length - 1} onClick={() => move.mutate(1)}>
            <ArrowDown aria-hidden />
          </Button>
          <Button size="sm" variant="ghost" aria-label={`Rename ${group.name}`} onClick={() => setName(group.name)}>
            Rename
          </Button>
          <Button size="sm" variant="ghost" aria-label={`${group.deprecated ? "Restore" : "Deprecate"} ${group.name}`} onClick={() => toggle.mutate(undefined)}>
            {group.deprecated ? "Restore" : "Deprecate"}
          </Button>
          {group.exercise_count === 0 && (
            <Button size="sm" variant="ghost" aria-label={`Delete ${group.name}`} onClick={() => remove.mutate(undefined)}>
              Delete
            </Button>
          )}
        </div>
      )}
      {err && <ErrorAlert>{errorMessage(err)}</ErrorAlert>}
    </li>
  );
}
