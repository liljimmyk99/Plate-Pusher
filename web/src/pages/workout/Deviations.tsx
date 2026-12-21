import { ArrowDown, ArrowUp, EllipsisVertical, MoreHorizontal } from "lucide-react";
import { useState } from "react";
import {
  errorMessage,
  useAddEntry,
  useEntryAction,
  useRemoveEntry,
  useReorderEntries,
  type Workout,
  type WorkoutEntry,
} from "@/api";
import { AddExerciseDialog } from "@/components/picker/AddExerciseDialog";
import { AddSupersetDialog } from "@/components/superset/AddSupersetDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { entryName } from "@/lib/logging";
import { toast } from "@/lib/toast";

const fail = (err: unknown) => toast.error(errorMessage(err));

/**
 * The entry menu (use case 7): Skip (or undo it), Swap exercise via the
 * variation-then-scheme picker (logged against the substitute, "swapped
 * from" kept), Add note, and Remove for an entry added during the workout.
 * Nothing here changes the routine.
 */
export function EntryMenu({ workoutId, entry }: { workoutId: string; entry: WorkoutEntry }) {
  const act = useEntryAction();
  const remove = useRemoveEntry();
  const [swapOpen, setSwapOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState(entry.notes ?? "");
  const ref = { workoutId, entryId: entry.id };
  const hasSets = entry.sets.length > 0;
  const name = entryName(entry);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" className="bg-transparent text-muted-foreground" aria-label={`Entry menu, ${name}`}>
            <EllipsisVertical aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {entry.status === "skipped" ? (
            <DropdownMenuItem onSelect={() => act.mutate({ ...ref, action: "unskip" }, { onError: fail })}>Undo skip</DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              disabled={hasSets}
              onSelect={() => act.mutate({ ...ref, action: "skip" }, { onError: fail })}
            >
              Skip
            </DropdownMenuItem>
          )}
          {entry.variant && (
            <DropdownMenuItem disabled={hasSets} onSelect={() => setSwapOpen(true)}>
              Swap exercise
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() => {
              setNote(entry.notes ?? "");
              setNoteOpen(true);
            }}
          >
            {entry.notes ? "Edit note" : "Add note"}
          </DropdownMenuItem>
          {entry.ad_hoc && !hasSets && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => remove.mutate(ref, { onError: fail })}>
                Remove
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <AddExerciseDialog
        open={swapOpen}
        onOpenChange={setSwapOpen}
        target="routine"
        title={`Swap ${name}`}
        onPicked={(r) => {
          if (r.kind !== "variant") return;
          act.mutate(
            { ...ref, action: "swap", body: { variant_id: r.variant.id } },
            { onSuccess: () => toast(`Swapped for ${r.variant.display_name}.`), onError: fail },
          );
        }}
      />

      <Dialog open={noteOpen} onOpenChange={setNoteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{`Note for ${name}`}</DialogTitle>
            <DialogDescription>Saved with this workout only</DialogDescription>
          </DialogHeader>
          <Textarea aria-label="Note" value={note} maxLength={4000} onChange={(e) => setNote(e.target.value)} />
          <DialogFooter>
            <Button
              disabled={act.isPending}
              onClick={() =>
                act.mutate({ ...ref, action: "note", notes: note.trim() || null }, { onSuccess: () => setNoteOpen(false), onError: fail })
              }
            >
              Save note
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export type AddMode = "exercise" | "superset" | null;

/**
 * The workout menu: Add exercise, Add superset (reuse one or build one),
 * Reorder, and any extra items (Discard). Added entries are ad hoc: the
 * routine never changes.
 */
export function WorkoutMenu({ workout, onAdd, extra }: { workout: Workout; onAdd: (mode: AddMode) => void; extra?: React.ReactNode }) {
  const [reorderOpen, setReorderOpen] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="bg-card" aria-label="Workout menu">
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={() => onAdd("exercise")}>Add exercise</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onAdd("superset")}>Add superset</DropdownMenuItem>
          <DropdownMenuItem disabled={workout.entries.length < 2} onSelect={() => setReorderOpen(true)}>
            Reorder
          </DropdownMenuItem>
          {extra}
        </DropdownMenuContent>
      </DropdownMenu>
      {reorderOpen && <ReorderSheet workout={workout} onClose={() => setReorderOpen(false)} />}
    </>
  );
}

/** The Add exercise and Add superset dialogs; the new entry goes at the end. */
export function AddEntryDialogs({
  workout,
  mode,
  onClose,
  onAdded,
}: {
  workout: Workout;
  mode: AddMode;
  onClose: () => void;
  /** Called with the new entry's index. */
  onAdded: (index: number) => void;
}) {
  const add = useAddEntry();
  const added = { onSuccess: (w: Workout) => onAdded(w.entries.length - 1), onError: fail };
  return (
    <>
      <AddExerciseDialog
        open={mode === "exercise"}
        onOpenChange={(o) => !o && onClose()}
        target="routine"
        onPicked={(r) => {
          if (r.kind === "variant") add.mutate({ workoutId: workout.id, body: { variant_id: r.variant.id } }, added);
        }}
      />
      <AddSupersetDialog
        open={mode === "superset"}
        onOpenChange={(o) => !o && onClose()}
        onDone={(s) => add.mutate({ workoutId: workout.id, body: { superset_id: s.id } }, added)}
      />
    </>
  );
}

/** Reorder the entries with Move up / Move down, then save. */
function ReorderSheet({ workout, onClose }: { workout: Workout; onClose: () => void }) {
  const [order, setOrder] = useState(workout.entries);
  const reorder = useReorderEntries();
  const move = (i: number, d: -1 | 1) =>
    setOrder((o) => {
      const next = o.slice();
      [next[i], next[i + d]] = [next[i + d], next[i]];
      return next;
    });
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="bottom" className="mx-auto max-h-[85dvh] max-w-xl overflow-y-auto sm:rounded-t-xl sm:border-x">
        <SheetHeader>
          <SheetTitle>Reorder</SheetTitle>
          <SheetDescription>Changes this workout only; the routine keeps its order</SheetDescription>
        </SheetHeader>
        <ol aria-label="Order" className="m-0 flex list-none flex-col gap-2 px-4 py-0">
          {order.map((e, i) => (
            <li key={e.id} className="flex min-h-14 items-center gap-2 rounded-xl border bg-card px-3">
              <span className="min-w-0 flex-1 font-semibold">{entryName(e)}</span>
              <Button variant="ghost" size="icon" aria-label={`Move ${entryName(e)} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUp aria-hidden />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Move ${entryName(e)} down`}
                disabled={i === order.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowDown aria-hidden />
              </Button>
            </li>
          ))}
        </ol>
        <SheetFooter>
          <Button
            className="h-12"
            disabled={reorder.isPending}
            onClick={() => reorder.mutate({ workoutId: workout.id, ids: order.map((e) => e.id) }, { onSuccess: onClose, onError: fail })}
          >
            Save order
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
