import { useState } from "react";
import { ApiError, errorMessage, unwrap, useLibMutation, useMuscleGroups, useVariants, type Exercise, type Schemas, type Variation } from "@/api";
import { FormField } from "@/components/FormField";
import { ErrorAlert } from "@/components/LoadError";
import { ExtraGroupsField, ResponsiveDialog } from "@/components/library/AddVariationSheet";
import { Segmented } from "@/components/Segmented";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { LOAD_HINTS, LOAD_LABELS, type LoadType } from "@/lib/weight";

type Tracking = Variation["tracking"];
const TRACKING_LABELS: Record<Tracking, string> = { weight_reps: "Weight × reps", duration: "Duration" };

/**
 * Edit a variation (use cases 2 and 16): rename, tracking and load (locked, with the reason, once
 * it has variants or logged sets), extra muscle groups and how-to notes. Only changed fields are
 * sent.
 *
 * @param props - The variation and its exercise, and whether it is open.
 * @returns The dialog.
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
    <ResponsiveDialog open={open} onOpenChange={onOpenChange} title={`Edit ${variation.display_name}`} description="Logged sets never change.">
      <Body exercise={exercise} variation={variation} onDone={() => onOpenChange(false)} />
    </ResponsiveDialog>
  );
}

/**
 * The dialog's form.
 *
 * @param props - The variation, its exercise, and `onDone`, called once it is saved.
 * @returns The form.
 */
function Body({ exercise, variation, onDone }: { exercise: Exercise; variation: Variation; onDone: () => void }) {
  const groups = useMuscleGroups(true).data ?? [];
  const variants = (useVariants(exercise.id, true).data ?? []).filter((v) => v.variation_id === variation.id);
  const [name, setName] = useState(variation.name ?? "");
  const [tracking, setTracking] = useState<Tracking>(variation.tracking);
  const [load, setLoad] = useState<LoadType>(variation.load);
  const [extras, setExtras] = useState(variation.extra_muscle_group_ids);
  const [notes, setNotes] = useState(variation.notes ?? "");
  const save = useLibMutation((api, body: Schemas["VariationUpdate"]) =>
    unwrap(api.PATCH("/v1/variations/{id}", { params: { path: { id: variation.id } }, body })),
  );
  const code = save.error instanceof ApiError ? save.error.code : null;
  const nameError =
    code === "variation_exists"
      ? "This exercise already has a variation with this name."
      : code === "variation_name_required"
        ? "Every variation needs a name while the exercise has two or more."
        : undefined;
  // The server is the authority (409 by code); variants and last-done dates show the lock before saving.
  const trackingLocked = code === "tracking_locked" || variants.length > 0;
  const loadLocked = code === "load_locked" || variants.some((v) => v.last_done !== null);
  const other = save.isError && !nameError && code !== "tracking_locked" && code !== "load_locked" ? errorMessage(save.error) : null;
  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        const was = variation.extra_muscle_group_ids;
        const sameExtras = extras.length === was.length && extras.every((g) => was.includes(g));
        const body = {
          ...((name.trim() || null) !== variation.name && { name: name.trim() || null }),
          ...(!trackingLocked && tracking !== variation.tracking && { tracking }),
          ...(!loadLocked && load !== variation.load && { load }),
          ...((notes.trim() || null) !== variation.notes && { notes: notes.trim() || null }),
          ...(!sameExtras && { extra_muscle_group_ids: extras }),
        };
        save.mutate(body, { onSuccess: onDone });
      }}
    >
      {other && <ErrorAlert>{other}</ErrorAlert>}
      <FormField label="Name" description={variation.name === null ? "Optional while it's the only variation" : undefined} error={nameError}>
        {(c) => <Input {...c} value={name} maxLength={80} autoComplete="off" onChange={(e) => setName(e.target.value)} />}
      </FormField>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">Tracking</span>
        {trackingLocked ? (
          <p className="m-0 text-sm text-muted-foreground">{`${TRACKING_LABELS[variation.tracking]} · can't change once the variation has variants.`}</p>
        ) : (
          <Segmented
            label="Tracking"
            value={tracking}
            options={(["weight_reps", "duration"] as const).map((t) => ({ value: t, label: TRACKING_LABELS[t] }))}
            onChange={setTracking}
            className="self-start"
          />
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">Load</span>
        {loadLocked ? (
          <p className="m-0 text-sm text-muted-foreground">{`${LOAD_LABELS[variation.load]} · can't change once the variation has logged sets.`}</p>
        ) : (
          <>
            <Segmented
              label="Load"
              value={load}
              options={(["weighted", "bodyweight", "assisted"] as const).map((l) => ({ value: l, label: LOAD_LABELS[l] }))}
              onChange={setLoad}
              className="self-start"
            />
            <p className="m-0 text-meta text-muted-foreground">{LOAD_HINTS[load]}</p>
          </>
        )}
      </div>
      <ExtraGroupsField exercise={exercise} groups={groups} value={extras} onChange={setExtras} />
      <FormField label="How to do it (optional)" description="One cue per line. Shown under the name while you log it.">
        {(c) => <Textarea {...c} rows={3} value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} />}
      </FormField>
      <Button type="submit" className="h-12" disabled={save.isPending}>
        Save
      </Button>
    </form>
  );
}
