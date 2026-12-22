import { useId, useState } from "react";
import { ErrorAlert } from "@/components/LoadError";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage, useDeleteAllData, type Schemas } from "../../api";
import { toast } from "../../lib/toast";

const WORD = "DELETE";

/**
 * A count with its noun.
 *
 * @param n - How many.
 * @param noun - The singular.
 * @returns For example "2 routines".
 */
const count = (n: number, noun: string) => `${n} ${n === 1 ? noun : `${noun}s`}`;

/**
 * What the toast says was deleted.
 *
 * @param r - The server's counts.
 * @returns The sentence.
 */
const summary = (r: Schemas["DeleteAllDataResult"]) =>
  `Deleted ${count(r.workouts, "workout")}, ${count(r.routines, "routine")} and ${count(r.exercises, "exercise")}.`;

/**
 * Settings → Data → Danger zone: "Delete all data" behind a confirm that needs DELETE typed.
 *
 * @returns The card and its confirm.
 */
export function DangerZone() {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const del = useDeleteAllData();
  const fieldId = useId();
  const ready = typed === WORD && !del.isPending;

  /** Closes the confirm and clears the typed word and any error. */
  function close() {
    setOpen(false);
    setTyped("");
    del.reset();
  }

  /** Deletes everything, then closes and says what went. A failure shows in the dialog. */
  function submit() {
    if (!ready) return;
    del.mutate(typed, {
      onSuccess: (result) => {
        close();
        toast(summary(result));
      },
    });
  }

  return (
    <SectionCard title={<span className="text-danger-alert-foreground">Danger zone</span>} description="This can’t be undone.">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="max-w-[520px]">
          <p className="m-0 text-sm font-semibold">Delete all data</p>
          <p className="m-0 text-meta text-muted-foreground">
            Removes every workout, routine, superset, exercise and import from your account. Your login, settings, muscle
            groups and routine groups stay.
          </p>
        </div>
        <Button variant="destructive" onClick={() => setOpen(true)}>
          Delete all data
        </Button>
      </div>

      <AlertDialog open={open} onOpenChange={(next) => !next && !del.isPending && close()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete all data?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes your whole workout history, including a workout in progress, and your library.
              Download a full backup first if you might want it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <form
            className="flex flex-col gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <Label htmlFor={fieldId}>Type {WORD} to confirm</Label>
            <Input id={fieldId} value={typed} autoComplete="off" autoCapitalize="characters" spellCheck={false} onChange={(e) => setTyped(e.target.value)} />
          </form>
          {del.isError && <ErrorAlert>{errorMessage(del.error)}</ErrorAlert>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={del.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={!ready}
              onClick={(e) => {
                // Stay open until the server answers.
                e.preventDefault();
                submit();
              }}
            >
              {del.isPending ? "Deleting…" : "Delete everything"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SectionCard>
  );
}
