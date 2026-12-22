import { DragOverlay, useDndContext } from "@dnd-kit/core";
import { Plus, X } from "lucide-react";
import { useState, type ComponentProps, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import {
  errorMessage,
  unwrap,
  useApi,
  useExercise,
  useLibMutation,
  useRoutine,
  useRoutineGroups,
  useRoutines,
  type RoutineDetail,
  type RoutineGroup,
  type Routine,
  type Superset,
  type Variant,
} from "@/api";
import { ErrorAlert, LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { TargetEditor } from "@/components/library/TargetEditor";
import { AddExerciseDialog } from "@/components/picker/AddExerciseDialog";
import { ExerciseList } from "@/components/picker/ExerciseList";
import { VariationPicker } from "@/components/picker/VariationPicker";
import { SectionLabel } from "@/components/SectionLabel";
import { dataOf } from "@/components/sortable/InsertContext";
import { DragArea, DropZone, MoveMenu, SortableRow, SortableRows, type Drop } from "@/components/sortable/Sortable";
import { inOrder, insertId, moveId } from "@/components/sortable/order";
import { AddSupersetDialog } from "@/components/superset/AddSupersetDialog";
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
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useIsWide } from "@/hooks/use-mobile";
import { supersetName } from "@/lib/library";
import { memberLetter, styleLabel, variantLabel } from "@/lib/scheme";
import { toast } from "@/lib/toast";
import { Page } from "../Page";
import { ShareDialog } from "@/components/share/ShareDialog";
import { DuplicateDialog } from "./DuplicateDialog";
import { GroupSelect } from "./GroupSelect";
import { routineDates, suggestedName } from "./routineText";
import { StackedLabel } from "@/components/FormField";

/** One item being edited: an isolated variant or a superset. */
type Item = { key: string; variant?: Variant; superset?: Superset };

let nextKey = 0;
/**
 * Gives an item a key of its own, since a routine can hold the same variant twice.
 *
 * @param it - The item.
 * @returns The item with its key.
 */
const keyed = (it: Omit<Item, "key">): Item => ({ key: `k${nextKey++}`, ...it });
/**
 * A saved routine's items, ready to edit.
 *
 * @param r - The routine.
 * @returns The items, with new keys.
 */
const fromRoutine = (r: RoutineDetail): Item[] => r.items.map((it) => keyed({ variant: it.variant ?? undefined, superset: it.superset ?? undefined }));
/**
 * An item as the API takes it.
 *
 * @param it - The item.
 * @returns Its variant's or its superset's id.
 */
const itemInput = (it: Item) => (it.variant ? { variant_id: it.variant.id } : { superset_id: it.superset!.id });
/**
 * Whether two lists hold the same variants and supersets in the same order. The items are only
 * saved when they don't, so that a rename leaves the modified date alone.
 *
 * @param a - One list.
 * @param b - The other list.
 * @returns True when they match.
 */
const sameList = (a: Item[], b: Item[]) =>
  a.length === b.length && a.every((x, i) => (x.variant?.id ?? x.superset?.id) === (b[i].variant?.id ?? b[i].superset?.id));

/**
 * New routine (`/routines/new?group=`) or the editor for an existing one.
 *
 * @returns The page.
 */
export function RoutineEditor() {
  const { id } = useParams();
  const groups = useRoutineGroups();
  const routines = useRoutines();
  const routine = useRoutine(id);
  const error = groups.error ?? routines.error ?? routine.error;
  if (error)
    return (
      <Page title="Routine">
        <LoadError message={errorMessage(error)} />
      </Page>
    );
  if (!groups.data || !routines.data || (id && !routine.data))
    return (
      <Page title="Routine">
        <LoadingSection label="routine" />
      </Page>
    );
  return <EditorForm key={id ?? "new"} routine={routine.data} groups={groups.data} routines={routines.data} />;
}

/**
 * The editor's form, once everything it needs has loaded. Nothing is saved until Save routine.
 *
 * @param props - The routine to edit (none for a new one), the groups, and every routine.
 * @returns The page.
 */
function EditorForm({ routine, groups, routines }: { routine?: RoutineDetail; groups: RoutineGroup[]; routines: Routine[] }) {
  const api = useApi();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const startGroup = routine ? routine.group_id : (params.get("group") ?? null);
  const [name, setName] = useState(() => routine?.name ?? suggestedName(groups.find((g) => g.id === startGroup), routines));
  const [group, setGroup] = useState<string | null>(startGroup);
  const [notes, setNotes] = useState(routine?.notes ?? "");
  const [items, setItems] = useState<Item[]>(() => (routine ? fromRoutine(routine) : []));
  const [picking, setPicking] = useState(false);
  const [addingSuperset, setAddingSuperset] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const save = useLibMutation(async () => {
    const body = items.map(itemInput);
    if (!routine) return unwrap(api.POST("/v1/routines", { body: { name: name.trim(), group_id: group ?? undefined, notes: notes.trim() || undefined, items: body } }));
    if (name.trim() !== routine.name || (notes.trim() || null) !== routine.notes || group !== routine.group_id)
      await unwrap(
        api.PATCH("/v1/routines/{id}", {
          params: { path: { id: routine.id } },
          body: { name: name.trim(), notes: notes.trim() || null, group_id: group },
        }),
      );
    if (!sameList(items, fromRoutine(routine)))
      return unwrap(api.PUT("/v1/routines/{id}/items", { params: { path: { id: routine.id } }, body: { items: body } }));
    return routine;
  });
  // Leave before the library refreshes: refetching the deleted routine would
  // 404 and unmount this form before an onSuccess callback could navigate.
  const remove = useLibMutation(async () => {
    await unwrap(api.DELETE("/v1/routines/{id}", { params: { path: { id: routine!.id } } }));
    toast(`${routine!.name} deleted`);
    navigate("/routines");
  });
  const copy = useLibMutation((client, from: string) => unwrap(client.GET("/v1/routines/{id}", { params: { path: { id: from } } })));

  const canSave = name.trim() !== "" && items.length > 0;
  /**
   * Changes one item in place, keeping its key.
   *
   * @param i - The item's index.
   * @param it - What to change.
   */
  const replace = (i: number, it: Partial<Item>) => setItems(items.map((x, j) => (j === i ? { ...x, ...it } : x)));
  const keys = items.map((it) => it.key);
  /**
   * Moves an item to where another one is.
   *
   * @param id - The moved item's key.
   * @param overId - The other item's key.
   */
  const move = (id: string, overId: string) => setItems(inOrder(items, moveId(keys, id, overId), (it) => it.key));

  // An exercise from the library panel, waiting for its scheme (and variation, unless that was chosen). Without `overId` it goes last.
  const wide = useIsWide();
  const [placing, setPlacing] = useState<{ exerciseId: string; variationId?: string; overId: string | null; after: boolean } | null>(null);
  /**
   * Adds the exercise being placed, where it was dropped.
   *
   * @param variant - The variant picked for it.
   */
  const insert = (variant: Variant) => {
    const it = keyed({ variant });
    setItems(inOrder([...items, it], insertId(keys, it.key, placing!.overId, placing!.after), (x) => x.key));
  };
  /**
   * Handles a drop: an item changes place, and an exercise from the library asks for its scheme
   * first.
   *
   * @param d - The drop.
   * @returns Nothing the caller uses.
   */
  const onDrop = (d: Drop) => {
    if (d.sameList) return d.id !== d.overId && move(d.id, d.overId);
    const [, exerciseId, variationId] = d.id.split(":");
    setPlacing({ exerciseId, variationId, overId: d.overId, after: d.after });
  };
  return (
    <Page title={routine ? routine.name : "New routine"}>
      <Link to={routine ? `/routines?selected=${routine.id}` : "/routines"} className="-mt-4 text-sm text-link">
        ‹ Routines
      </Link>
      <DragArea onDrop={onDrop}>
        <div className="flex items-start gap-6">
          <form
            aria-label={routine ? "Edit routine" : "New routine"}
            className="flex max-w-3xl min-w-0 flex-1 flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (canSave)
                save.mutate(undefined, {
                  onSuccess: (r) => {
                    toast(routine ? "Routine saved" : "Routine created");
                    navigate(`/routines?selected=${r.id}`);
                  },
                });
            }}
          >
            <StackedLabel>
              Routine name
              <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className="h-14 font-heading text-2xl font-semibold text-foreground" />
            </StackedLabel>
            <GroupSelect groups={groups} value={group} onChange={setGroup} />
            {!routine && group === null && <p className="-mt-2 m-0 text-meta text-muted-foreground">No group picked yet · optional, defaults to No group</p>}
            {routine && <p className="m-0 text-meta text-muted-foreground">{routineDates(routine)}</p>}

            {items.length === 0 ? (
              <DropZone id="empty" name="the routine" accepts={["exercise"]}>
                <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-planned-border p-6 text-center">
                  <p className="m-0 font-semibold">No exercises yet</p>
                  <p className="m-0 text-sm text-muted-foreground">
                    {wide
                      ? "Drag an exercise here from the library, or add one below. You can reorder them later."
                      : "Add an exercise or a superset to start this routine. You can reorder them later."}
                  </p>
                </div>
              </DropZone>
            ) : (
              <SortableRows ids={keys}>
                <ol className="m-0 flex list-none flex-col gap-3 p-0">
                  {items.map((it, i) => (
                    <SortableRow key={it.key} id={it.key} name={itemTitle(it)} kind="item" accepts={["exercise"]}>
                      {(handle) => (
                        <ItemCard
                          item={it}
                          index={i}
                          routineId={routine?.id}
                          handle={handle}
                          menu={<MoveMenu name={itemTitle(it)} ids={keys} id={it.key} onMove={move} />}
                          onRemove={() => setItems(items.filter((_, j) => j !== i))}
                          onChange={(next) => replace(i, next)}
                        />
                      )}
                    </SortableRow>
                  ))}
                </ol>
              </SortableRows>
            )}

            <div className="flex flex-wrap gap-2.5">
              <Button type="button" variant="outline" className="h-13 flex-1 border-dashed" onClick={() => setPicking(true)}>
                <Plus aria-hidden /> Add exercise
              </Button>
              <Button type="button" variant="outline" className="h-13 flex-1 border-dashed border-superset-border text-superset-foreground" onClick={() => setAddingSuperset(true)}>
                <Plus aria-hidden /> Add superset
              </Button>
            </div>
            {!routine && routines.length > 0 && (
              <CopyFrom
                routines={routines}
                onPick={(from) => copy.mutate(from, { onSuccess: (r) => setItems(fromRoutine(r)) })}
              />
            )}
            <StackedLabel>
              Notes (optional)
              <Textarea value={notes} rows={2} maxLength={4000} onChange={(e) => setNotes(e.target.value)} />
            </StackedLabel>

            {save.isError && <ErrorAlert>{errorMessage(save.error)}</ErrorAlert>}
            <div className="flex flex-wrap items-center justify-end gap-2.5 border-t pt-3">
              {!canSave && <p className="m-0 mr-auto text-meta text-muted-foreground">Save turns on once there's a name and at least one item</p>}
              {routine && (
                <>
                  <Button type="button" variant="ghost" onClick={() => setDeleting(true)}>
                    Delete
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setDuplicating(true)}>
                    Duplicate
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setSharing(true)}>
                    Share…
                  </Button>
                </>
              )}
              <Button type="button" variant="ghost" asChild>
                <Link to="/routines">Cancel</Link>
              </Button>
              <Button type="submit" className="h-12" disabled={!canSave || save.isPending}>
                Save routine
              </Button>
            </div>
          </form>
          {wide && <LibraryPanel onPick={(e, variationId) => setPlacing({ exerciseId: e.id, variationId, overId: null, after: false })} />}
        </div>
        <DraggedExercise />
      </DragArea>

      {placing && <PickSchemeDialog title="Add to routine" exerciseId={placing.exerciseId} variationId={placing.variationId} onClose={() => setPlacing(null)} onPicked={insert} />}
      <AddExerciseDialog open={picking} onOpenChange={setPicking} target="routine" onPicked={(r) => r.kind === "variant" && setItems([...items, keyed({ variant: r.variant })])} />
      <AddSupersetDialog open={addingSuperset} onOpenChange={setAddingSuperset} onDone={(s) => setItems([...items, keyed({ superset: s })])} />
      {routine && (
        <>
          <DuplicateDialog routine={routine} groups={groups} open={duplicating} onOpenChange={setDuplicating} />
          <ShareDialog kind="routine" id={routine.id} open={sharing} onOpenChange={setSharing} />
          <AlertDialog open={deleting} onOpenChange={setDeleting}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{`Delete ${routine.name}?`}</AlertDialogTitle>
                <AlertDialogDescription>Exercises, variants and supersets stay in your library. Past workouts keep the routine's name.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  onClick={() => remove.mutate(undefined)}
                >
                  Delete routine
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </Page>
  );
}

/**
 * Fills a new routine with a copy of another routine's items.
 *
 * @param props - The routines to copy from, and `onPick` with the chosen one's id.
 * @returns The field.
 */
function CopyFrom({ routines, onPick }: { routines: Routine[]; onPick: (id: string) => void }) {
  return (
    <div className="flex max-w-xs flex-col gap-1.5">
      <span id="copy-from" className="text-sm font-semibold">
        Copy from…
      </span>
      <Select onValueChange={onPick}>
        <SelectTrigger aria-labelledby="copy-from">
          <SelectValue placeholder="Copy an existing routine" />
        </SelectTrigger>
        <SelectContent>
          {routines.map((r) => (
            <SelectItem key={r.id} value={r.id}>
              {r.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * What an item is called.
 *
 * @param it - The item.
 * @returns The exercise's display name, or the superset's name.
 */
const itemTitle = (it: Item) => (it.variant ? it.variant.display_name : supersetName(it.superset!));

/**
 * The exercise library beside the editor (wide screens): drag one to its place, or click to add it
 * at the end.
 *
 * @param props - `onPick`, called with the exercise, and with the variation when one was clicked.
 * @returns The panel.
 */
function LibraryPanel({ onPick }: Pick<ComponentProps<typeof ExerciseList>, "onPick">) {
  const [query, setQuery] = useState("");
  return (
    <aside aria-label="Exercise library" className="sticky top-4 flex max-h-[calc(100dvh-14.5rem)] min-h-96 w-88 shrink-0 flex-col gap-3 rounded-2xl border bg-card p-4 xl:w-md 2xl:w-xl">
      <div>
        <SectionLabel as="h2" className="m-0">Exercise library</SectionLabel>
        <p className="m-0 text-meta text-muted-foreground">Drag into place, or click to add last. Open an exercise to pick a variation</p>
      </div>
      <ExerciseList draggable query={query} onQuery={setQuery} onPick={onPick} className="min-h-0 flex-1" />
    </aside>
  );
}

/**
 * What follows the pointer while an exercise leaves the panel (whose scroll box would clip the row
 * itself).
 *
 * @returns The overlay.
 */
function DraggedExercise() {
  const { active } = useDndContext();
  const data = active && dataOf(active);
  return (
    <DragOverlay dropAnimation={null}>
      {data?.kind === "exercise" && <div className="flex min-h-12 items-center rounded-lg border border-primary bg-muted px-3 text-sm font-medium shadow-lg">{data.name}</div>}
    </DragOverlay>
  );
}

/**
 * One item: its variation and variant, its shared target and the other routines sharing it.
 *
 * @param props - The item and its index, the routine's id (none while it is new), its drag handle
 *   and menu, and `onRemove` and `onChange`.
 * @returns The card.
 */
function ItemCard({
  item,
  index,
  routineId,
  handle,
  menu,
  onRemove,
  onChange,
}: {
  item: Item;
  index: number;
  routineId?: string;
  handle: ReactNode;
  menu: ReactNode;
  onRemove: () => void;
  onChange: (it: Partial<Item>) => void;
}) {
  const title = itemTitle(item);
  return (
    <article aria-label={`${index + 1}. ${title}`} className={`flex flex-col gap-3 rounded-2xl border bg-card p-4 ${item.superset ? "border-superset-border" : ""}`}>
      <div className="flex items-center gap-2">
        <span className="-ml-3">{handle}</span>
        <span className="flex size-6.5 items-center justify-center rounded-full bg-accent text-meta font-semibold text-muted-foreground tabular-nums">{index + 1}</span>
        {item.superset && <Badge variant="superset">Superset</Badge>}
        <span className="min-w-0 flex-1 text-lg font-semibold">{title}</span>
        {menu}
        <Button type="button" size="icon" variant="ghost" aria-label={`Remove ${title}`} onClick={onRemove}>
          <X aria-hidden />
        </Button>
      </div>
      {item.variant ? (
        <VariantRow variant={item.variant} routineId={routineId} onChange={(v) => onChange({ variant: v })} />
      ) : (
        <SupersetRows superset={item.superset!} routineId={routineId} onChange={(s) => onChange({ superset: s })} />
      )}
    </article>
  );
}

/**
 * One variant: its scheme and target, with Edit target, Change, and the other routines that share
 * the target.
 *
 * @param props - The variant, the routine being edited, `onChange`, and its `letter` in a
 *   superset, where Change is left out.
 * @returns The row.
 */
function VariantRow({ variant, routineId, onChange, letter }: { variant: Variant; routineId?: string; onChange: (v: Variant) => void; letter?: string }) {
  const [editing, setEditing] = useState(false);
  const [changing, setChanging] = useState(false);
  const others = variant.used_by.filter((r) => r.id !== routineId).map((r) => r.name);
  const label = variantLabel(variant);
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-muted px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        {letter && <span className="w-5 font-semibold text-muted-foreground">{letter}</span>}
        <span className="flex min-w-0 flex-1 flex-col">
          {letter && <span className="text-sm font-medium">{variant.display_name}</span>}
          <span className={`text-sm tabular-nums ${variant.style === "drop" ? "text-drop-foreground" : "text-info"}`}>{label}</span>
        </span>
        {variant.style === "drop" && <Badge variant="drop">{styleLabel(variant)}</Badge>}
        {!editing && !(variant.to_failure && variant.tracking === "duration") && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(true)} aria-label={`Edit target for ${variant.display_name} ${label}`}>
            Edit target
          </Button>
        )}
        {!letter && (
          <Button type="button" size="sm" variant="outline" onClick={() => setChanging(true)} aria-label={`Change scheme for ${variant.display_name}`}>
            Change
          </Button>
        )}
      </div>
      {editing && <TargetEditor variant={variant} onDone={() => setEditing(false)} onSaved={onChange} />}
      {others.length > 0 && <span className="text-meta text-info">{`Shared target · also in ${others.join(", ")}`}</span>}
      {changing && <PickSchemeDialog title={`Change ${variant.display_name}`} exerciseId={variant.exercise_id} onClose={() => setChanging(false)} onPicked={onChange} />}
    </div>
  );
}

/**
 * A superset's members, with Edit superset.
 *
 * @param props - The superset, the routine being edited, and `onChange`.
 * @returns The rows.
 */
function SupersetRows({ superset, routineId, onChange }: { superset: Superset; routineId?: string; onChange: (s: Superset) => void }) {
  const [editing, setEditing] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      {superset.members.map((m) => (
        <VariantRow
          key={m.variant.id}
          letter={memberLetter(m.position)}
          variant={m.variant}
          routineId={routineId}
          onChange={(v) => onChange({ ...superset, members: superset.members.map((x) => (x.variant.id === v.id ? { ...x, variant: v } : x)) })}
        />
      ))}
      <Button type="button" variant="ghost" className="self-start text-link" onClick={() => setEditing(true)}>
        Edit superset
      </Button>
      <AddSupersetDialog open={editing} onOpenChange={setEditing} superset={superset} onDone={onChange} />
    </div>
  );
}

/**
 * Pick a variation and scheme of one exercise: to change an item, or place one from the library
 * panel.
 *
 * @param props - The title, the exercise, its variation when that is already chosen, `onClose`,
 *   and `onPicked` with the variant.
 * @returns The dialog.
 */
function PickSchemeDialog({ title, exerciseId, variationId, onClose, onPicked }: { title: string; exerciseId: string; variationId?: string; onClose: () => void; onPicked: (v: Variant) => void }) {
  const exercise = useExercise(exerciseId);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {exercise.data ? (
          <VariationPicker
            exercise={exercise.data}
            variationId={variationId}
            target="routine"
            onClose={onClose}
            onPicked={(r) => {
              if (r.kind === "variant") onPicked(r.variant);
              onClose();
            }}
          />
        ) : (
          <LoadingSection label="exercise" />
        )}
      </DialogContent>
    </Dialog>
  );
}
