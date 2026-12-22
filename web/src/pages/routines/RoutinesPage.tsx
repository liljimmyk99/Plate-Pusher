import { useDndContext } from "@dnd-kit/core";
import { ChevronRight, MoreHorizontal, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import {
  errorMessage,
  unwrap,
  useCurrentWorkout,
  useLibMutation,
  useRoutine,
  useRoutineGroups,
  useRoutines,
  useStartWorkout,
  type Routine,
  type RoutineGroup,
} from "@/api";
import { ErrorAlert, LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { dataOf } from "@/components/sortable/InsertContext";
import { DragArea, DropZone, MoveMenuItems, SortableRow, SortableRows, type Drop } from "@/components/sortable/Sortable";
import { inOrder, insertId, moveId, useSavedOrder } from "@/components/sortable/order";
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
import { localToday } from "@/lib/dates";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { Page } from "../Page";
import { ShareDialog } from "@/components/share/ShareDialog";
import { DuplicateDialog } from "./DuplicateDialog";
import { itemSummary, routineDates, routineMeta } from "./routineText";
import { SectionLabel } from "@/components/SectionLabel";

/** Drag ids say what they are: a group and a routine can have the same id. `empty:` is a group with no routines. */
const NO_GROUP = "none";
/**
 * A group's drag id.
 *
 * @param id - The group's id.
 * @returns The drag id.
 */
const groupDragId = (id: string) => `group:${id}`;
/**
 * A routine's drag id.
 *
 * @param id - The routine's id.
 * @returns The drag id.
 */
const routineDragId = (id: string) => `routine:${id}`;
type Placement = { routine: Routine; groupId: string | null; ids: string[] };

/**
 * Routines (use case 4): listed by group, then No group, in the user's order. Groups can be added,
 * renamed, reordered and deleted (their routines move to No group). Groups drag among themselves; a
 * routine drags within its group or into another. On desktop a routine opens in a side panel.
 *
 * @returns The page.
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
  const groupList = groups.data ?? [];
  const reorderGroups = useLibMutation((api, ids: string[]) => unwrap(api.PUT("/v1/routine-groups/order", { body: { ids } })));
  const groupOrder = useSavedOrder(groupList.map((g) => g.id), (ids, settled) => reorderGroups.mutate(ids, { onSettled: settled }));

  const place = useLibMutation(async (api, { routine, groupId, ids }: Placement) => {
    if (groupId !== routine.group_id)
      await unwrap(api.PATCH("/v1/routines/{id}", { params: { path: { id: routine.id } }, body: { group_id: groupId } }));
    await unwrap(api.PUT("/v1/routines/order", { body: { group_id: groupId, ids } }));
  });
  // Shown at once; the refreshed list (or, on an error, the server's) takes over when the save settles.
  const [placing, setPlacing] = useState<Placement | null>(null);
  const saved = routines.data ?? [];
  const all = placing
    ? inOrder(
        saved.map((r) => (r.id === placing.routine.id ? { ...r, group_id: placing.groupId } : r)).filter((r) => r.group_id === placing.groupId),
        placing.ids,
        (r) => r.id,
      ).concat(saved.filter((r) => r.id !== placing.routine.id && r.group_id !== placing.groupId))
    : saved;
  /**
   * Shows a routine in its new place and saves it. Ignored while another move is being saved.
   *
   * @param p - The routine, its group, and that group's new order.
   */
  const placeRoutine = (p: Placement) => {
    if (placing) return;
    setPlacing(p);
    place.mutate(p, {
      // The move can work and the order fail: reload what the server has.
      onError: () => void routines.refetch(),
      onSettled: () => setPlacing(null),
    });
  };
  /**
   * The routines of a group, in the order shown.
   *
   * @param groupId - The group's id, or null for No group.
   * @returns Their ids.
   */
  const idsIn = (groupId: string | null) => all.filter((r) => r.group_id === groupId).map((r) => r.id);
  /**
   * Moves a routine within its group.
   *
   * @param id - The routine's id.
   * @param overId - The routine whose place it takes.
   */
  const moveRoutine = (id: string, overId: string) => {
    const routine = all.find((r) => r.id === id)!;
    placeRoutine({ routine, groupId: routine.group_id, ids: moveId(idsIn(routine.group_id), id, overId) });
  };
  /**
   * Handles a drop: a group among the groups, or a routine in its group, in another, or in an empty
   * one.
   *
   * @param d - The drop.
   */
  const onDrop = (d: Drop) => {
    if (d.id === d.overId) return;
    const [kind, id] = d.id.split(":");
    const [overKind, overId] = d.overId.split(":");
    if (kind === "group") return groupOrder.move(id, overId);
    if (d.sameList) return moveRoutine(id, overId);
    const routine = all.find((r) => r.id === id)!;
    const empty = overKind === "empty";
    const groupId = empty ? (overId === NO_GROUP ? null : overId) : all.find((r) => r.id === overId)!.group_id;
    placeRoutine({ routine, groupId, ids: insertId(idsIn(groupId), id, empty ? null : overId, d.after) });
  };
  const orderError = reorderGroups.error ?? place.error;
  const section = { selected, moveRoutine, saving: placing !== null };
  /**
   * Opens a routine: beside the list on desktop, on its own screen on a phone.
   *
   * @param r - The routine.
   * @returns Whatever the router returns; no caller uses it.
   */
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
            {orderError && <ErrorAlert>{errorMessage(orderError)}</ErrorAlert>}
            <DragArea onDrop={onDrop}>
              <SortableRows ids={groupOrder.order.map(groupDragId)} disabled={groupOrder.saving}>
                {inOrder(groupList, groupOrder.order, (g) => g.id).map((g) => (
                  <SortableRow key={g.id} id={groupDragId(g.id)} name={g.name} kind="group" as="div">
                    {(handle) => (
                      <GroupSection
                        group={g}
                        handle={handle}
                        moves={{ ids: groupOrder.order, id: g.id, onMove: groupOrder.move, disabled: groupOrder.saving }}
                        routines={all.filter((r) => r.group_id === g.id)}
                        onSelect={select}
                        {...section}
                      />
                    )}
                  </SortableRow>
                ))}
              </SortableRows>
              <NoGroupSection always={groupList.length === 0} routines={all.filter((r) => r.group_id === null)} onSelect={select} {...section} />
            </DragArea>
          </div>
          {!isMobile && selected && all.some((r) => r.id === selected) && (
            <RoutinePanel id={selected} groups={groups.data!} />
          )}
        </div>
      )}
    </Page>
  );
}

/**
 * The form for a new group.
 *
 * @param props - `onDone`, called once it is added or cancelled.
 * @returns The form.
 */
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

type SectionProps = {
  routines: Routine[];
  selected: string | null;
  onSelect: (r: Routine) => void;
  moveRoutine: (id: string, overId: string) => void;
  saving: boolean;
};

/**
 * No group: shown when it has routines or is the only section, and while a routine is dragged, so
 * one can land there.
 *
 * @param props - The section's routines and handlers, and `always` to show it even when empty.
 * @returns The section, or false when it is hidden.
 */
function NoGroupSection({ always, ...props }: SectionProps & { always: boolean }) {
  const { active } = useDndContext();
  const dragging = active && dataOf(active)?.kind === "routine";
  return (always || dragging || props.routines.length > 0) && <GroupSection group={null} {...props} />;
}

/**
 * One group with its menu and routines, or No group.
 *
 * @param props - The group (null for No group), its drag handle and moves, its routines, the
 *   selected one, and the handlers.
 * @returns The section.
 */
function GroupSection({
  group,
  handle,
  moves,
  routines,
  selected,
  onSelect,
  moveRoutine,
  saving,
}: SectionProps & {
  group: RoutineGroup | null;
  handle?: ReactNode;
  moves?: Parameters<typeof MoveMenuItems>[0];
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const title = group?.name ?? "No group";
  const rename = useLibMutation((api, name: string) =>
    unwrap(api.PATCH("/v1/routine-groups/{id}", { params: { path: { id: group!.id } }, body: { name } })),
  );
  const remove = useLibMutation((api) => unwrap(api.DELETE("/v1/routine-groups/{id}", { params: { path: { id: group!.id } } })));
  const ids = routines.map((r) => r.id);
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
          {handle}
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
                <DropdownMenuSeparator />
                {moves && <MoveMenuItems {...moves} />}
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
      <SortableRows ids={ids.map(routineDragId)} disabled={saving}>
        {routines.map((r) => (
          <SortableRow key={r.id} id={routineDragId(r.id)} name={r.name} kind="routine" as="div" className="flex items-center gap-1">
            {(rowHandle) => (
              <>
                {rowHandle}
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
                    <DropdownMenuSeparator />
                    <MoveMenuItems ids={ids} id={r.id} onMove={moveRoutine} disabled={saving} />
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          </SortableRow>
        ))}
      </SortableRows>
      {routines.length === 0 && (
        <DropZone id={`empty:${group?.id ?? NO_GROUP}`} name={title} accepts={["routine"]}>
          <Link
            to={addHref}
            draggable={false}
            className="flex min-h-14 items-center justify-center rounded-xl border border-dashed border-planned-border text-sm font-semibold text-muted-foreground no-underline hover:bg-accent"
          >
            {group ? `Create a routine in ${group.name}` : "Create a routine"}
          </Link>
        </DropZone>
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

/**
 * The selected routine beside the list (desktop): its items, with Edit, Start workout and
 * Duplicate. Start is disabled while a workout is in progress.
 *
 * @param props - The routine's id, and the groups.
 * @returns The panel.
 */
function RoutinePanel({ id, groups }: { id: string; groups: RoutineGroup[] }) {
  const routine = useRoutine(id);
  const [duplicating, setDuplicating] = useState(false);
  const navigate = useNavigate();
  const start = useStartWorkout();
  const busy = Boolean(useCurrentWorkout().data);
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
        <Button
          className="h-12 flex-1"
          disabled={busy || start.isPending}
          title={busy ? "Finish or discard the workout in progress first" : undefined}
          onClick={() =>
            start.mutate(
              { routine_id: r.id, date: localToday() },
              { onSuccess: () => void navigate("/workout"), onError: (err) => toast.error(errorMessage(err)) },
            )
          }
        >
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
