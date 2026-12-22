import { useId, useState, type ReactNode } from "react";
import { ApiError, errorMessage, unwrap, useLibMutation, useMuscleGroups, type Exercise, type MuscleGroup, type Variation } from "@/api";
import { FormField } from "@/components/FormField";
import { ErrorAlert } from "@/components/LoadError";
import { Segmented } from "@/components/Segmented";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useIsMobile } from "@/hooks/use-mobile";
import { suggestVariationName } from "@/lib/variationName";
import { LOAD_HINTS, LOAD_LABELS, type LoadType } from "@/lib/weight";
import { Chip } from "./Chip";

/**
 * A bottom sheet on a phone, a dialog on desktop. Its body mounts only while open, so form state
 * starts fresh each time.
 *
 * @param props - Whether it is open, its title and description, and the body as `children`.
 * @returns The sheet or dialog.
 */
export function ResponsiveDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  const mobile = useIsMobile();
  if (mobile)
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="bottom" className="max-h-[90dvh] gap-3 overflow-y-auto rounded-t-2xl p-4">
          <SheetHeader className="p-0 pr-8">
            <SheetTitle>{title}</SheetTitle>
            {description && <SheetDescription>{description}</SheetDescription>}
          </SheetHeader>
          {children}
        </SheetContent>
      </Sheet>
    );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/**
 * A variation's extra muscle groups: the exercise's groups as a fixed "Always: …" line, then every
 * other group as a toggle chip (picked ones orange-outlined). Deprecated groups show only when
 * already picked.
 *
 * @param props - The exercise, every muscle group, the picked ids and `onChange`.
 * @returns The field.
 */
export function ExtraGroupsField({
  exercise,
  groups,
  value,
  onChange,
}: {
  exercise: Pick<Exercise, "muscle_group_ids">;
  groups: MuscleGroup[];
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const id = useId();
  const always = exercise.muscle_group_ids.map((id) => groups.find((g) => g.id === id)?.name).filter(Boolean);
  const others = groups.filter((g) => !exercise.muscle_group_ids.includes(g.id) && (!g.deprecated || value.includes(g.id)));
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className="text-sm font-semibold">
        Muscle groups
      </span>
      <div role="group" aria-labelledby={id} className="flex flex-wrap items-center gap-2">
        <span className="text-meta text-muted-foreground">{`Always: ${always.join(", ")} ·`}</span>
        {others.map((g) => {
          const on = value.includes(g.id);
          return (
            <Chip key={g.id} selected={on} aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== g.id) : [...value, g.id])}>
              {g.name}
            </Chip>
          );
        })}
      </div>
      <p className="m-0 text-meta text-muted-foreground">The exercise's groups always apply and can't be removed here. Extras count for this variation only.</p>
    </div>
  );
}

/**
 * Add a variation (use cases 2 and 16), from the exercise page and the picker's Other…. While the
 * exercise's only variation is unnamed, it asks to name that one too (prefilled with a suggestion)
 * and previews both display names; then the new one's name, load, extra muscle groups and notes.
 * `onAdded` gets the created variation.
 *
 * @param props - The exercise, whether it is open, and `onAdded`.
 * @returns The sheet.
 */
export function AddVariationSheet({
  exercise,
  open,
  onOpenChange,
  onAdded,
}: {
  exercise: Exercise;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded?: (v: Variation) => void;
}) {
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add a variation"
      description={exercise.variations.some((v) => v.name === null) ? `${exercise.name} becomes the title for both. Neither is the default.` : undefined}
    >
      <AddBody
        exercise={exercise}
        onDone={(v) => {
          onOpenChange(false);
          onAdded?.(v);
        }}
        onCancel={() => onOpenChange(false)}
      />
    </ResponsiveDialog>
  );
}

/**
 * The Add variation form.
 *
 * @param props - The exercise, `onDone` with the created variation, and `onCancel`.
 * @returns The form.
 */
function AddBody({ exercise, onDone, onCancel }: { exercise: Exercise; onDone: (v: Variation) => void; onCancel: () => void }) {
  const groups = useMuscleGroups(true).data ?? [];
  const unnamed = exercise.variations.find((v) => v.name === null);
  const first = unnamed ?? exercise.variations[0];
  const [existing, setExisting] = useState(() => (unnamed ? suggestVariationName(exercise, unnamed) : ""));
  const [name, setName] = useState("");
  const [load, setLoad] = useState<LoadType>(first?.load ?? "weighted");
  const [extras, setExtras] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const add = useLibMutation((api) =>
    unwrap(
      api.POST("/v1/exercises/{id}/variations", {
        params: { path: { id: exercise.id } },
        body: {
          name: name.trim(),
          ...(unnamed ? { existing_variation_name: existing.trim() } : {}),
          load,
          extra_muscle_group_ids: extras,
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        },
      }),
    ),
  );
  const code = add.error instanceof ApiError ? add.error.code : null;
  const nameError = code === "variation_exists" ? "This exercise already has a variation with this name." : undefined;
  const existingError = code === "variation_name_required" ? "Name the one you have too." : undefined;
  const other = add.isError && !nameError && !existingError ? errorMessage(add.error) : null;
  const ready = name.trim() && (!unnamed || existing.trim());
  /**
   * A display name for the preview.
   *
   * @param n - The variation's name as typed.
   * @param fallback - What to show while it is empty.
   * @returns "Exercise · Variation".
   */
  const shown = (n: string, fallback: string) => `${exercise.name} · ${n.trim() || fallback}`;
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) add.mutate(undefined, { onSuccess: onDone });
      }}
    >
      <div role="group" aria-label="You'll see" className="flex flex-col gap-0.5 rounded-lg border bg-background px-3 py-2 text-sm">
        <span className="text-xs font-semibold text-muted-foreground">You'll see</span>
        {unnamed && <span>{shown(existing, "…")}</span>}
        <span>{shown(name, "…")}</span>
        {unnamed && <span className="text-xs text-muted-foreground">You can rename either later.</span>}
      </div>
      {other && <ErrorAlert>{other}</ErrorAlert>}
      {unnamed && (
        <div className="flex flex-col gap-2 rounded-xl border border-info-alert-border bg-info-alert p-3">
          <span className="text-xs font-semibold text-info-alert-foreground">First, name the one you have</span>
          <FormField
            label={`Existing variation · ${exercise.variant_count} ${exercise.variant_count === 1 ? "variant" : "variants"}`}
            description="Suggested from the exercise. History stays with it."
            error={existingError}
          >
            {(c) => <Input {...c} value={existing} maxLength={80} autoComplete="off" onChange={(e) => setExisting(e.target.value)} />}
          </FormField>
        </div>
      )}
      <FormField label="New variation" error={nameError}>
        {(c) => <Input {...c} value={name} placeholder="e.g. Cable, Seated, Incline" maxLength={80} autoComplete="off" autoFocus={!unnamed} onChange={(e) => setName(e.target.value)} />}
      </FormField>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">Load</span>
        <Segmented
          label={`Load for ${name.trim() || "the new variation"}`}
          value={load}
          options={(["weighted", "bodyweight", "assisted"] as const).map((l) => ({ value: l, label: LOAD_LABELS[l] }))}
          onChange={setLoad}
          className="self-start"
        />
        <p className="m-0 text-meta text-muted-foreground">{LOAD_HINTS[load]}</p>
      </div>
      <ExtraGroupsField exercise={exercise} groups={groups} value={extras} onChange={setExtras} />
      <FormField label="How to do it (optional)" description="One cue per line. Shown under the name while you log it.">
        {(c) => <Textarea {...c} rows={2} value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} />}
      </FormField>
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="h-12 flex-1" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" className="h-12 flex-[2]" disabled={!ready || add.isPending}>
          {`Add ${name.trim() || "variation"}`}
        </Button>
      </div>
    </form>
  );
}
