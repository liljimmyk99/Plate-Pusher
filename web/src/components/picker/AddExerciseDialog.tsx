import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ExercisePicker } from "./ExercisePicker";
import type { PickResult, PickTarget } from "./pick";

/**
 * The picker in a dialog (full height at phone width).
 *
 * @param props - Whether it is open, what is being added to, and `onPicked`.
 * @returns The dialog.
 */
export function AddExerciseDialog({
  open,
  onOpenChange,
  target,
  onPicked,
  title = "Add exercise",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: PickTarget;
  onPicked: (r: PickResult) => void;
  title?: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Pick the exercise, then which variation and scheme</DialogDescription>
        </DialogHeader>
        {open && (
          <ExercisePicker
            target={target}
            onPicked={(r) => {
              onPicked(r);
              onOpenChange(false);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
