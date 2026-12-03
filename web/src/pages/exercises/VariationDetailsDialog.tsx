import { useState } from "react";
import { errorMessage, fieldErrors, unwrap, useLibMutation, useMuscleGroups, type Exercise, type Variation } from "@/api";
import { FormField } from "@/components/FormField";
import { ErrorAlert } from "@/components/LoadError";
import { MuscleGroupPicker, type GroupChoice } from "@/components/library/MuscleGroupPicker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

/**
 * A variation's own notes and muscle groups (use cases 2 and 16). Groups
 * default to "Same as exercise"; unticking it picks the variation's own, whose
 * primary is what counts for volume and streaks.
 */
export function VariationDetailsDialog({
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
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        {open && <Body exercise={exercise} variation={variation} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function Body({ exercise, variation, onDone }: { exercise: Exercise; variation: Variation; onDone: () => void }) {
  const groups = useMuscleGroups(true).data ?? [];
  const [notes, setNotes] = useState(variation.notes ?? "");
  const [inherit, setInherit] = useState(variation.muscle_groups === null);
  const [choice, setChoice] = useState<GroupChoice>(
    variation.muscle_groups
      ? {
          primary: variation.muscle_groups.primary_muscle_group_id,
          secondary: variation.muscle_groups.secondary_muscle_group_ids,
        }
      : {
          primary: exercise.primary_muscle_group_id,
          secondary: exercise.secondary_muscle_group_ids,
        },
  );
  const save = useLibMutation((api) =>
    unwrap(
      api.PATCH("/v1/variations/{id}", {
        params: { path: { id: variation.id } },
        body: {
          notes: notes.trim() || null,
          muscle_groups: inherit
            ? null
            : {
                primary_muscle_group_id: choice.primary ?? "",
                secondary_muscle_group_ids: choice.secondary,
              },
        },
      }),
    ),
  );
  const problem = !inherit && !choice.primary ? "Pick at least one muscle group." : null;
  const errors = fieldErrors(save.error);
  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem) save.mutate(undefined, { onSuccess: onDone });
      }}
    >
      <DialogHeader>
        <DialogTitle>{`${exercise.name} · ${variation.name}`}</DialogTitle>
        <DialogDescription>Notes and muscle groups for this variation only. Logged sets never change.</DialogDescription>
      </DialogHeader>
      {save.isError && <ErrorAlert>{errorMessage(save.error)}</ErrorAlert>}
      <FormField
        label="Variation notes"
        description="One cue per line, shown after the exercise's notes while you log it."
        error={errors.notes}
      >
        {(c) => <Textarea {...c} rows={3} value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} />}
      </FormField>
      <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
        <Checkbox checked={inherit} onCheckedChange={(c) => setInherit(c === true)} />
        Same muscle groups as the exercise
      </label>
      {!inherit && <MuscleGroupPicker groups={groups} value={choice} onChange={setChoice} />}
      <DialogFooter>
        {problem && <p className="m-0 mr-auto self-center text-[13px] text-muted-foreground">{problem}</p>}
        <Button type="submit" disabled={Boolean(problem) || save.isPending}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
