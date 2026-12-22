import type { Superset } from "@/api";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SupersetBuilder } from "./SupersetBuilder";

/**
 * Add superset (or Edit superset with `superset`) in a dialog.
 *
 * @param props - Whether it is open, the superset to edit, if any, what a new one is added to (a
 *   routine unless given), and `onDone` with the result.
 * @returns The dialog.
 */
export function AddSupersetDialog({
  open,
  onOpenChange,
  superset,
  target,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  superset?: Superset;
  target?: "routine" | "workout";
  onDone: (s: Superset) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{superset ? "Edit superset" : "Add superset"}</DialogTitle>
          <DialogDescription>Members are done back to back in rounds, A then B and so on. Each keeps its own target.</DialogDescription>
        </DialogHeader>
        {open && (
          <SupersetBuilder
            superset={superset}
            target={target}
            onDone={(s) => {
              onDone(s);
              onOpenChange(false);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
