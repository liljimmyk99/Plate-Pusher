import { ArrowDown, ArrowUp, MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { errorMessage, unwrap, useLibMutation, useMuscleGroups, type MuscleGroup } from "@/api";
import { ErrorAlert, LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

type Confirm = { group: MuscleGroup; kind: "deprecate" | "delete" } | null;

const exercises = (n: number) => `${n} ${n === 1 ? "exercise" : "exercises"}`;
const countLabel = (g: MuscleGroup) => (g.exercise_count === 0 ? "Not used" : exercises(g.exercise_count));

/**
 * Muscle groups: add, rename, reorder (Move up/down), deprecate and restore;
 * delete only unused ones. Deprecate and Delete ask first. On a phone each
 * row's actions sit in a ⋯ menu.
 *
 * shortcut: no drag handle, since no drag library is installed; Move up/down
 * reorders. Add one with a drag library if reordering by hand gets tedious.
 */
export function MuscleGroupsSection() {
  const groups = useMuscleGroups(true);
  const mobile = useIsMobile();
  const [name, setName] = useState("");
  const [confirm, setConfirm] = useState<Confirm>(null);
  const add = useLibMutation((api, n: string) => unwrap(api.POST("/v1/muscle-groups", { body: { name: n } })));
  const toggle = useLibMutation((api, g: MuscleGroup) =>
    unwrap(api.POST(g.deprecated ? "/v1/muscle-groups/{id}/restore" : "/v1/muscle-groups/{id}/deprecate", { params: { path: { id: g.id } } })),
  );
  const remove = useLibMutation((api, id: string) => unwrap(api.DELETE("/v1/muscle-groups/{id}", { params: { path: { id } } })));
  const list = groups.data ?? [];
  const move = useLibMutation((api, v: { index: number; d: -1 | 1 }) => {
    const ids = list.map((g) => g.id);
    [ids[v.index], ids[v.index + v.d]] = [ids[v.index + v.d], ids[v.index]];
    return unwrap(api.PUT("/v1/muscle-groups/order", { body: { ids } }));
  });
  const err = toggle.error ?? remove.error ?? move.error;
  const actions = {
    onMove: (index: number, d: -1 | 1) => move.mutate({ index, d }),
    onToggle: (g: MuscleGroup) => (g.deprecated ? toggle.mutate(g) : setConfirm({ group: g, kind: "deprecate" })),
    onDelete: (g: MuscleGroup) => setConfirm({ group: g, kind: "delete" }),
  };

  return (
    <SectionCard
      title="Muscle groups"
      description="Only an exercise’s primary group counts toward volume and streaks. A group in use can be deprecated, not deleted: it leaves the pickers but stays in history and analytics."
    >
      <div className="flex flex-col gap-4">
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) add.mutate(name.trim(), { onSuccess: () => setName("") });
          }}
        >
          <Input
            aria-label="New muscle group"
            placeholder="New muscle group, e.g. Core"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            className="flex-[1_1_240px]"
          />
          <Button type="submit" disabled={!name.trim() || add.isPending}>
            Add group
          </Button>
        </form>
        {add.isError && <ErrorAlert>{errorMessage(add.error)}</ErrorAlert>}
        {groups.isPending ? (
          <LoadingSection label="muscle groups" />
        ) : groups.isError ? (
          <LoadError message={errorMessage(groups.error)} onRetry={() => void groups.refetch()} />
        ) : list.length === 0 ? (
          <p className="m-0 text-muted-foreground">No muscle groups yet. Add one above to sort your exercises.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {list.map((g, i) => (
              <GroupRow key={g.id} group={g} index={i} last={i === list.length - 1} mobile={mobile} {...actions} />
            ))}
          </ul>
        )}
        {err && <ErrorAlert>{errorMessage(err)}</ErrorAlert>}
      </div>

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          {confirm?.kind === "delete" ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{`Delete ${confirm.group.name}?`}</AlertDialogTitle>
                <AlertDialogDescription>{`No exercise uses ${confirm.group.name}, so it can be deleted. It leaves every picker and filter. This can’t be undone, but you can add it again later.`}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep it</AlertDialogCancel>
                <AlertDialogAction onClick={() => remove.mutate(confirm.group.id)}>
                  Delete group
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : (
            confirm && (
              <>
                <AlertDialogHeader>
                  <AlertDialogTitle>{`Deprecate ${confirm.group.name}?`}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {confirm.group.exercise_count === 0
                      ? `No exercise uses ${confirm.group.name}. It leaves the pickers for new exercises. Restore it any time.`
                      : `${exercises(confirm.group.exercise_count)} ${confirm.group.exercise_count === 1 ? "uses" : "use"} ${confirm.group.name}. It leaves the pickers for new exercises, but those exercises, your history and analytics keep it. Restore it any time.`}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction variant="default" onClick={() => toggle.mutate(confirm.group)}>
                    Deprecate
                  </AlertDialogAction>
                </AlertDialogFooter>
              </>
            )
          )}
        </AlertDialogContent>
      </AlertDialog>
    </SectionCard>
  );
}

function GroupRow({
  group,
  index,
  last,
  mobile,
  onMove,
  onToggle,
  onDelete,
}: {
  group: MuscleGroup;
  index: number;
  last: boolean;
  mobile: boolean;
  onMove: (index: number, d: -1 | 1) => void;
  onToggle: (g: MuscleGroup) => void;
  onDelete: (g: MuscleGroup) => void;
}) {
  const [name, setName] = useState<string | null>(null);
  const rename = useLibMutation((api, n: string) => unwrap(api.PATCH("/v1/muscle-groups/{id}", { params: { path: { id: group.id } }, body: { name: n } })));
  const unused = group.exercise_count === 0;
  const toggleLabel = group.deprecated ? "Restore" : "Deprecate";

  return (
    <li aria-label={group.name} className="flex flex-col gap-2 rounded-lg bg-muted px-2 py-1">
      {name !== null ? (
        <form
          className="flex min-h-14 flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) rename.mutate(name.trim(), { onSuccess: () => setName(null) });
          }}
        >
          <Input aria-label={`New name for ${group.name}`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className="max-w-xs" autoFocus />
          <Button type="submit" size="sm" disabled={!name.trim() || rename.isPending}>
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setName(null)}>
            Cancel
          </Button>
        </form>
      ) : (
        <div className="flex min-h-14 flex-wrap items-center gap-1">
          <span className={cn("flex min-w-0 flex-1 items-center gap-x-2.5 gap-y-0.5", mobile ? "flex-col items-start" : "flex-wrap", group.deprecated && "opacity-70")}>
            <span className="font-semibold">{group.name}</span>
            <span className="text-meta text-muted-foreground tabular-nums">{countLabel(group)}</span>
            {group.deprecated && <Badge variant="planned">Deprecated</Badge>}
          </span>
          {mobile ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon" variant="ghost" aria-label={`More for ${group.name}`}>
                  <MoreHorizontal aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setName(group.name)}>Rename</DropdownMenuItem>
                <DropdownMenuItem disabled={index === 0} onSelect={() => onMove(index, -1)}>
                  Move up
                </DropdownMenuItem>
                <DropdownMenuItem disabled={last} onSelect={() => onMove(index, 1)}>
                  Move down
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => onToggle(group)}>{toggleLabel}</DropdownMenuItem>
                {unused && <DropdownMenuItem onSelect={() => onDelete(group)}>Delete</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <>
              <Button size="icon-sm" variant="ghost" aria-label={`Move ${group.name} up`} disabled={index === 0} onClick={() => onMove(index, -1)}>
                <ArrowUp aria-hidden />
              </Button>
              <Button size="icon-sm" variant="ghost" aria-label={`Move ${group.name} down`} disabled={last} onClick={() => onMove(index, 1)}>
                <ArrowDown aria-hidden />
              </Button>
              <Button size="sm" variant="ghost" aria-label={`Rename ${group.name}`} onClick={() => setName(group.name)}>
                Rename
              </Button>
              <Button size="sm" variant="outline" className="min-w-26" aria-label={`${toggleLabel} ${group.name}`} onClick={() => onToggle(group)}>
                {toggleLabel}
              </Button>
              {/* Delete only for unused groups; the spacer keeps the columns lined up. */}
              {unused ? (
                <Button size="sm" variant="ghost" className="w-18 text-danger-alert-foreground" aria-label={`Delete ${group.name}`} onClick={() => onDelete(group)}>
                  Delete
                </Button>
              ) : (
                <span aria-hidden="true" className="w-18" />
              )}
            </>
          )}
        </div>
      )}
      {rename.isError && <ErrorAlert>{errorMessage(rename.error)}</ErrorAlert>}
    </li>
  );
}
