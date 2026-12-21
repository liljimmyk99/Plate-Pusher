import { ArrowDown, ArrowUp, ChevronRight, MoreHorizontal, Plus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { errorMessage, unwrap, useLibMutation, useRoutine, useRoutineGroups, useRoutines, type Routine, type RoutineGroup } from "@/api";
import { ErrorAlert, LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { Page } from "../Page";
import { ShareDialog } from "@/components/share/ShareDialog";
import { DuplicateDialog } from "./DuplicateDialog";
import { itemSummary, routineDates, routineMeta } from "./routineText";
import { SectionLabel } from "@/components/SectionLabel";

/**
 * Routines (use case 4): listed by group, then No group, in the user's
 * order. Groups can be added, renamed, reordered and deleted (their
 * routines move to No group). On desktop a routine opens in a side panel.
 */
export function RoutinesPage() {
  const groups = useRoutineGroups();
  const routines = useRoutines();
  const [params, setParams] = useSearchParams();
  const selected = params.get("selected");
  const [addingGroup, setAddingGroup] = useState(false);
  const isMobile = useIsMobile();
  const navigate = useNavigate();

  const loading = groups.isPending || routines.isPending;
  const error = groups.error ?? routines.error;
  const all = routines.data ?? [];
  const select = (r: Routine) => (isMobile ? navigate(`/routines/${r.id}`) : setParams({ selected: r.id }, { replace: true }));

  return (
    <Page
      title="Routines"
      actions={
        <>
          <Button variant="outline" onClick={() => setAddingGroup(true)}>
            <Plus aria-hidden /> New group
          </Button>
          <Button asChild>
            <Link to="/routines/new">
              <Plus aria-hidden /> New routine
            </Link>
          </Button>
        </>
      }
    >
      {error ? (
        <LoadError message={errorMessage(error)} onRetry={() => (void groups.refetch(), void routines.refetch())} />
      ) : loading ? (
        <LoadingSection label="routines" />
      ) : (
        <div className="flex flex-wrap items-start gap-6">
          <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-5">
            {addingGroup && <NewGroupForm onDone={() => setAddingGroup(false)} />}
            {groups.data!.map((g, i) => (
              <GroupSection
                key={g.id}
                group={g}
                groups={groups.data!}
                index={i}
                routines={all.filter((r) => r.group_id === g.id)}
                selected={selected}
                onSelect={select}
              />
            ))}
            {(all.some((r) => r.group_id === null) || groups.data!.length === 0) && (
              <GroupSection group={null} groups={groups.data!} index={-1} routines={all.filter((r) => r.group_id === null)} selected={selected} onSelect={select} />
            )}
          </div>
          {!isMobile && selected && all.some((r) => r.id === selected) && (
            <RoutinePanel id={selected} groups={groups.data!} />
          )}
        </div>
      )}
    </Page>
  );
}

function NewGroupForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const add = useLibMutation((api, n: string) => unwrap(api.POST("/v1/routine-groups", { body: { name: n } })));
  return (
    <form
      aria-label="New group"
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) add.mutate(name.trim(), { onSuccess: onDone });
      }}
    >
      <Input aria-label="Group name" placeholder="e.g. Push" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className="max-w-xs" autoFocus />
      <Button type="submit" disabled={!name.trim() || add.isPending}>
        Add group
      </Button>
      <Button type="button" variant="ghost" onClick={onDone}>
        Cancel
      </Button>
      {add.isError && <ErrorAlert>{errorMessage(add.error)}</ErrorAlert>}
    </form>
  );
}

function GroupSection({
  group,
  groups,
  index,
  routines,
  selected,
  onSelect,
}: {
  group: RoutineGroup | null;
  groups: RoutineGroup[];
  index: number;
  routines: Routine[];
  selected: string | null;
  onSelect: (r: Routine) => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const title = group?.name ?? "No group";
  const rename = useLibMutation((api, name: string) =>
    unwrap(api.PATCH("/v1/routine-groups/{id}", { params: { path: { id: group!.id } }, body: { name } })),
  );
  const remove = useLibMutation((api) => unwrap(api.DELETE("/v1/routine-groups/{id}", { params: { path: { id: group!.id } } })));
  const moveGroup = useLibMutation((api, d: -1 | 1) => {
    const ids = groups.map((g) => g.id);
    [ids[index], ids[index + d]] = [ids[index + d], ids[index]];
    return unwrap(api.PUT("/v1/routine-groups/order", { body: { ids } }));
  });
  const moveRoutine = useLibMutation((api, { i, d }: { i: number; d: -1 | 1 }) => {
    const ids = routines.map((r) => r.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    return unwrap(api.PUT("/v1/routines/order", { body: { group_id: group?.id ?? null, ids } }));
  });
  const [sharing, setSharing] = useState<string | null>(null);
  const addHref = group ? `/routines/new?group=${group.id}` : "/routines/new";
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      {renaming !== null ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (renaming.trim()) rename.mutate(renaming.trim(), { onSuccess: () => setRenaming(null) });
          }}
        >
          <Input aria-label={`New name for ${title}`} value={renaming} maxLength={80} onChange={(e) => setRenaming(e.target.value)} className="max-w-xs" autoFocus />
          <Button type="submit" size="sm" disabled={!renaming.trim()}>
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setRenaming(null)}>
            Cancel
          </Button>
          {rename.isError && <ErrorAlert>{errorMessage(rename.error)}</ErrorAlert>}
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-1">
          <SectionLabel as="h2" className="m-0 flex-1">{`${title} · ${routines.length}`}</SectionLabel>
          {group && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-sm" variant="ghost" aria-label={`${title} group actions`}>
                  <MoreHorizontal aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setRenaming(title)}>Rename</DropdownMenuItem>
                <DropdownMenuItem disabled={index === 0} onSelect={() => moveGroup.mutate(-1)}>
                  Move up
                </DropdownMenuItem>
                <DropdownMenuItem disabled={index === groups.length - 1} onSelect={() => moveGroup.mutate(1)}>
                  Move down
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setDeleting(true)}>Delete group</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button size="sm" variant="link" asChild>
            <Link to={addHref} aria-label={`Add a ${title} routine`}>
              + Add
            </Link>
          </Button>
        </div>
      )}
      {routines.map((r, i) => (
        <div key={r.id} className="flex items-center gap-1">
          <button
            type="button"
            aria-pressed={selected === r.id}
            onClick={() => onSelect(r)}
            className={cn(
              "flex min-h-15 min-w-0 flex-1 items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/35 focus-visible:outline-none",
              selected === r.id && "border-primary bg-primary/5",
            )}
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-base font-semibold">{r.name}</span>
              <span className="text-meta text-muted-foreground">{routineMeta(r)}</span>
              <span className="text-xs text-muted-foreground">{routineDates(r)}</span>
            </span>
            <ChevronRight aria-hidden className="size-5 text-muted-foreground" />
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${r.name}`}>
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setSharing(r.id)}>Share…</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <div className="flex flex-col">
            <Button size="icon-sm" variant="ghost" aria-label={`Move ${r.name} up`} disabled={i === 0} onClick={() => moveRoutine.mutate({ i, d: -1 })}>
              <ArrowUp aria-hidden />
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label={`Move ${r.name} down`} disabled={i === routines.length - 1} onClick={() => moveRoutine.mutate({ i, d: 1 })}>
              <ArrowDown aria-hidden />
            </Button>
          </div>
        </div>
      ))}
      {routines.length === 0 && (
        <Link
          to={addHref}
          className="flex min-h-14 items-center justify-center rounded-xl border border-dashed border-planned-border text-sm font-semibold text-muted-foreground no-underline hover:bg-accent"
        >
          {group ? `Create a routine in ${group.name}` : "Create a routine"}
        </Link>
      )}
      {sharing && <ShareDialog kind="routine" id={sharing} open onOpenChange={(o) => !o && setSharing(null)} />}
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{`Delete the ${title} group?`}</AlertDialogTitle>
            <AlertDialogDescription>Its routines move to No group. No routine is deleted.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => remove.mutate(undefined)}>Delete group</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/** The selected routine beside the list (desktop): its items, Edit, Start workout and Duplicate. */
function RoutinePanel({ id, groups }: { id: string; groups: RoutineGroup[] }) {
  const routine = useRoutine(id);
  const [duplicating, setDuplicating] = useState(false);
  const r = routine.data;
  if (!r) return <LoadingSection label="routine" className="flex-[1_1_360px]" />;
  const group = groups.find((g) => g.id === r.group_id)?.name ?? "No group";
  return (
    <aside aria-label="Selected routine" className="flex min-w-0 flex-[1_1_360px] flex-col gap-3.5 rounded-2xl border bg-card p-5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <SectionLabel as="div">{group}</SectionLabel>
          <h2 className="m-0 mt-0.5 font-heading text-2xl font-semibold">{r.name}</h2>
          <div className="mt-0.5 text-sm text-muted-foreground">{`${routineMeta(r)} · ${routineDates(r)}`}</div>
          {r.suggested && <Badge className="mt-1">Suggested</Badge>}
        </div>
        <Button variant="outline" asChild>
          <Link to={`/routines/${r.id}`}>Edit</Link>
        </Button>
      </div>
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {r.items.map((it) => {
          const s = itemSummary(it);
          return (
            <li key={it.id} className="flex items-center gap-2.5 rounded-lg bg-muted px-3 py-2.5">
              <span className="min-w-0 flex-1 font-medium">{s.name}</span>
              <span className={cn("text-right text-meta tabular-nums", s.kind === "drop" ? "text-drop-foreground" : s.kind === "superset" ? "text-superset-foreground" : "text-muted-foreground")}>
                {s.scheme}
              </span>
            </li>
          );
        })}
        {r.items.length === 0 && <li className="text-sm text-muted-foreground">No exercises yet</li>}
      </ol>
      <div className="flex flex-wrap gap-2.5">
        <Button className="h-12 flex-1" disabled title="Logging arrives in M2">
          Start workout
        </Button>
        <Button variant="outline" className="h-12" onClick={() => setDuplicating(true)}>
          Duplicate
        </Button>
      </div>
      <DuplicateDialog routine={r} groups={groups} open={duplicating} onOpenChange={setDuplicating} />
    </aside>
  );
}
