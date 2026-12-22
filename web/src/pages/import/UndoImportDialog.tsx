import { errorMessage, useUndoImport, useUndoPreview, type ImportUndoPreview } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { toast } from "@/lib/toast";

/**
 * A count with its word: "1 workout", "3 workouts".
 *
 * @param n - The count.
 * @param one - The word, in the singular.
 * @param many - The plural, when it isn't just an "s" more.
 * @returns The text.
 */
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * What would be removed besides the workouts, as labelled lists (empty ones left out).
 *
 * @param p - What the undo would delete.
 * @returns The lists that have something in them.
 */
function extras(p: ImportUndoPreview): { label: string; names: string[] }[] {
  return [
    { label: "Exercises", names: p.exercises },
    { label: "Variations", names: p.variations },
    { label: "Variants", names: p.variants },
    { label: "Supersets", names: p.supersets },
    { label: "Saved names (aliases)", names: p.aliases },
  ].filter((g) => g.names.length > 0);
}

/**
 * Undo import: says what will be deleted before anything is. The workouts always go; the exercises,
 * variations, variants, supersets and aliases the import created go too, unless the user keeps
 * them.
 *
 * @param props - The import, whether it is open, and what to call when it closes or the import is
 *   undone.
 * @returns The dialog.
 */
export function UndoImportDialog({
  importId,
  fileName,
  open,
  onClose,
  onUndone,
}: {
  importId: string;
  fileName: string;
  open: boolean;
  onClose: () => void;
  onUndone?: () => void;
}) {
  const preview = useUndoPreview(open ? importId : undefined);
  const undo = useUndoImport();
  const p = preview.data;
  const more = p ? extras(p) : [];
  const routines = p?.routines ?? [];

  /**
   * Undoes the import, then says so and closes.
   *
   * @param keepExercises - Whether to keep what it created besides workouts.
   */
  function run(keepExercises: boolean) {
    undo.mutate(
      { id: importId, keepExercises },
      {
        onSuccess: () => {
          toast("Import undone");
          onClose();
          onUndone?.();
        },
      },
    );
  }

  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{`Undo import of ${fileName}?`}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-3 text-left">
              {preview.isPending && <LoadingSection label="what will be deleted" rows={2} />}
              {preview.isError && <ErrorAlert>{errorMessage(preview.error)}</ErrorAlert>}
              {p && (
                <>
                  <p className="m-0">{`This deletes ${plural(p.workouts, "workout")} (${plural(p.sets, "set")}) it added.`}</p>
                  {routines.length > 0 && (
                    <section aria-label="Routine" className="rounded-md border bg-background p-3">
                      <h3 className="m-0 text-meta font-semibold text-foreground">{`Routine you saved from it, removed either way (${routines.length})`}</h3>
                      <ul className="m-0 list-disc pl-5">
                        {routines.map((n) => (
                          <li key={n}>{n}</li>
                        ))}
                      </ul>
                    </section>
                  )}
                  {more.length > 0 ? (
                    <>
                      <p className="m-0">It also created these, which nothing else uses. Remove them too, or keep them in your library:</p>
                      <div className="flex max-h-56 flex-col gap-2 overflow-auto rounded-md border bg-background p-3">
                        {more.map((g) => (
                          <section key={g.label} aria-label={g.label}>
                            <h3 className="m-0 text-meta font-semibold text-foreground">{`${g.label} (${g.names.length})`}</h3>
                            <ul className="m-0 list-disc pl-5">
                              {g.names.map((n) => (
                                <li key={n}>{n}</li>
                              ))}
                            </ul>
                          </section>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className="m-0">It created no exercises that would be removed.</p>
                  )}
                </>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {undo.isError && <ErrorAlert>{errorMessage(undo.error)}</ErrorAlert>}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          {p && more.length > 0 && (
            <Button variant="outline" disabled={undo.isPending} onClick={() => run(true)}>
              Undo, keep exercises
            </Button>
          )}
          <Button variant="destructive" disabled={!p || undo.isPending} onClick={() => run(false)}>
            {more.length > 0 ? "Undo and remove exercises" : "Undo import"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
