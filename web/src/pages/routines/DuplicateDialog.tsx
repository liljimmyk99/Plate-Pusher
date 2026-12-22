import { useState } from "react";
import { useNavigate } from "react-router";
import { errorMessage, unwrap, useLibMutation, type RoutineDetail, type RoutineGroup } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { GroupSelect } from "./GroupSelect";
import { StackedLabel } from "@/components/FormField";

/**
 * Duplicate a routine: a new name and group; items are copied with fresh dates.
 *
 * @param props - The routine to copy, the groups to choose from, and the dialog's open state.
 * @returns The dialog.
 */
export function DuplicateDialog({
  routine,
  groups,
  open,
  onOpenChange,
}: {
  routine: RoutineDetail;
  groups: RoutineGroup[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const [name, setName] = useState(`${routine.name} (copy)`);
  const [group, setGroup] = useState<string | null>(routine.group_id);
  const dup = useLibMutation((api) =>
    unwrap(api.POST("/v1/routines/{id}/duplicate", { params: { path: { id: routine.id } }, body: { name: name.trim(), group_id: group } })),
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            dup.mutate(undefined, { onSuccess: (r) => (onOpenChange(false), navigate(`/routines?selected=${r.id}`)) });
          }}
        >
          <DialogHeader>
            <DialogTitle>{`Duplicate ${routine.name}`}</DialogTitle>
            <DialogDescription>The copy gets the same items and its own created and modified dates</DialogDescription>
          </DialogHeader>
          <StackedLabel>
            Name
            <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </StackedLabel>
          <GroupSelect groups={groups} value={group} onChange={setGroup} />
          {dup.isError && <ErrorAlert>{errorMessage(dup.error)}</ErrorAlert>}
          <DialogFooter>
            <Button type="submit" disabled={!name.trim() || dup.isPending}>
              Duplicate
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
