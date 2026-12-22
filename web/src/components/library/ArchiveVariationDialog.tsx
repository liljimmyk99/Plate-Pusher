import { errorMessage, unwrap, useLibMutation, type Exercise, type Variation } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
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

/**
 * Confirms archiving a variation. When one unarchived variation would be left, it says that one
 * shows as just the exercise name from now on (before → after) and that restoring brings the name
 * back.
 *
 * @param props - The variation and its exercise, and whether it is open.
 * @returns The dialog.
 */
export function ArchiveVariationDialog({
  exercise,
  variation,
  open,
  onOpenChange,
}: {
  exercise: Exercise;
  variation: Variation;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const archive = useLibMutation((api) => unwrap(api.POST("/v1/variations/{id}/archive", { params: { path: { id: variation.id } } })));
  const name = variation.name ?? exercise.name;
  const left = exercise.variations.filter((v) => !v.archived && v.id !== variation.id);
  const survivor = left.length === 1 ? left[0] : null;
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{`Archive ${name}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {survivor?.name
              ? `${survivor.name} will be the only variation left, so it shows as just ${exercise.name} everywhere. Its name is kept, and comes back if you restore ${name}.`
              : `${name} leaves pickers until you restore it.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {survivor?.name && (
          <div className="flex flex-col gap-1 rounded-lg border bg-background px-3 py-2 text-sm">
            <span className="text-muted-foreground">Before → after</span>
            <span>{`${exercise.name} · ${survivor.name} → ${exercise.name}`}</span>
          </div>
        )}
        <p className="m-0 text-sm text-muted-foreground">{`${name}'s variants and their history stay in History and Analytics.`}</p>
        {archive.isError && <ErrorAlert>{errorMessage(archive.error)}</ErrorAlert>}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={archive.isPending}
            onClick={(e) => {
              e.preventDefault();
              archive.mutate(undefined, { onSuccess: () => onOpenChange(false) });
            }}
          >
            {`Archive ${name}`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
