import { RadioGroup } from "@/components/ui/radio-group";
import { useId, useState } from "react";
import { useNavigate } from "react-router";
import { errorMessage, fieldErrors, unwrap, useExercises, useLibMutation, useMuscleGroups, useVariants, type Exercise, type Variation } from "@/api";
import { FormField } from "@/components/FormField";
import { ErrorAlert } from "@/components/LoadError";
import { SectionLabel } from "@/components/SectionLabel";
import { ResponsiveDialog } from "@/components/library/AddVariationSheet";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { schemeLabel, variantLabel } from "@/lib/scheme";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { suggestVariationName } from "@/lib/variationName";
import { LOAD_LABELS } from "@/lib/weight";

const OWN = "own";

/**
 * Move or merge a variation (use case 19): pick an exercise, then either keep it as its own
 * variation there or merge it into one of that exercise's; then a warning that it can't be undone
 * before anything changes. Afterwards the destination opens. An exercise's only variation takes the
 * exercise with it.
 *
 * @param props - The variation and its exercise, and whether it is open.
 * @returns The dialog, or nothing while closed.
 */
export function MoveVariationDialog({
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
  return open ? <MoveBody exercise={exercise} variation={variation} onClose={() => onOpenChange(false)} /> : null;
}

/**
 * The move form and its confirmation, mounted only while open so they start fresh.
 *
 * @param props - The variation, its exercise and `onClose`.
 * @returns The two dialogs.
 */
function MoveBody({ exercise, variation, onClose }: { exercise: Exercise; variation: Variation; onClose: () => void }) {
  const id = useId();
  const navigate = useNavigate();
  const groups = useMuscleGroups(true).data ?? [];
  const exercises = useExercises();
  const only = exercise.variations.length === 1;
  const oldName = variation.name ?? exercise.name;
  const [step, setStep] = useState<"form" | "confirm">("form");
  const [query, setQuery] = useState("");
  const [destId, setDestId] = useState<string | null>(only ? null : exercise.id);
  const [target, setTarget] = useState<string | null>(null);
  const [name, setName] = useState(oldName);
  const [existing, setExisting] = useState("");
  const [keep, setKeep] = useState(false);

  const others = (exercises.data ?? []).filter((e) => e.id !== exercise.id);
  const choices = (only ? others : [exercise, ...others]).filter((e) => e.name.toLowerCase().includes(query.trim().toLowerCase()));
  const dest = destId === exercise.id ? exercise : others.find((e) => e.id === destId);
  const into = dest?.variations.find((v) => v.id === target);
  const own = target === OWN;
  const unnamed = own ? dest?.variations.find((v) => v.name === null) : undefined;

  const mine = useVariants(exercise.id, true);
  const theirs = useVariants(into ? destId! : undefined, true);
  /**
   * A variation's variants outside supersets.
   *
   * @param vs - The exercise's variants, once loaded.
   * @param variationId - The variation's id.
   * @returns Its isolated variants.
   */
  const isolated = (vs: typeof mine.data, variationId: string) => (vs ?? []).filter((v) => v.variation_id === variationId && v.superset_id === null);
  const combined = into
    ? isolated(theirs.data, into.id).filter((b) => isolated(mine.data, variation.id).some((a) => a.style === b.style && a.scheme_key === b.scheme_key))
    : [];

  /**
   * Muscle groups by name.
   *
   * @param ids - The groups' ids.
   * @returns The names, separated by commas.
   */
  const groupNames = (ids: string[]) => ids.map((g) => groups.find((x) => x.id === g)?.name ?? "").join(", ");
  // The old exercise's groups the variation would stop counting toward.
  const has = [...(into?.effective_muscle_group_ids ?? dest?.muscle_group_ids ?? []), ...variation.extra_muscle_group_ids];
  const lost = dest && dest.id !== exercise.id ? exercise.muscle_group_ids.filter((g) => !has.includes(g)) : [];
  // What merging adds to the kept variation, past sets included.
  const gained = into ? [...variation.extra_muscle_group_ids, ...(keep ? lost : [])].filter((g) => !into.effective_muscle_group_ids.includes(g)) : [];

  const move = useLibMutation(async (api) => {
    const e = await unwrap(
      api.POST("/v1/variations/{id}/move", {
        params: { path: { id: variation.id } },
        body: {
          ...(into
            ? { into_id: into.id }
            : { exercise_id: dest!.id, name: name.trim(), ...(unnamed ? { existing_variation_name: existing.trim() } : {}) }),
          keep_muscle_groups: keep && lost.length > 0,
        },
      }),
    );
    // Leave before the library refreshes: this exercise may be gone.
    toast(into ? `Merged into ${into.display_name}` : `Moved to ${e.name}`);
    onClose();
    navigate(`/exercises/${e.id}?variation=${into?.id ?? variation.id}`);
  });
  const errors = fieldErrors(move.error);

  /**
   * Whether two names are the same to the API, which ignores case and outer spaces.
   *
   * @param a - One name.
   * @param b - The other.
   * @returns True when they match.
   */
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const problem = !dest
    ? "Choose an exercise."
    : !target
      ? "Choose what happens to it there."
      : own && !name.trim()
        ? "Name the variation."
        : unnamed && !existing.trim()
          ? "Name the one already there too."
          : own && ((unnamed && same(existing, name)) || dest.variations.some((v) => v.name && same(v.name, name)))
            ? `${dest.name} already has a variation with this name.`
            : null;

  /**
   * Picks the destination exercise and resets the answers that depended on the last one.
   *
   * @param e - The exercise, or null to choose again.
   */
  const choose = (e: Exercise | null) => {
    setDestId(e?.id ?? null);
    setTarget(null);
    setKeep(false);
    const v = e?.variations.find((x) => x.name === null);
    setExisting(v ? suggestVariationName(e!, v) : "");
  };
  /**
   * Whether this variation can't be merged into another, because their load or tracking differ.
   *
   * @param v - The other variation.
   * @returns True when they can't be merged.
   */
  const mismatch = (v: Variation) => v.load !== variation.load || v.tracking !== variation.tracking;
  const intoName = (dest?.id === exercise.id ? into?.name : into?.display_name) ?? "";

  return (
    <>
      <ResponsiveDialog
        open={step === "form"}
        onOpenChange={(o) => !o && onClose()}
        title={`Move or merge ${oldName}`}
        description={only ? `${exercise.name} has only this variation, so the whole exercise goes with it.` : "Its variants, targets, routines and history go with it."}
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!problem) setStep("confirm");
          }}
        >
          {move.isError && <ErrorAlert>{errorMessage(move.error)}</ErrorAlert>}
          {!dest ? (
            <div className="flex flex-col gap-2">
              <Input type="search" aria-label="Search exercises" placeholder="Search exercises" value={query} onChange={(e) => setQuery(e.target.value)} />
              <ul aria-label="Exercises" className="m-0 flex max-h-[45dvh] list-none flex-col gap-1.5 overflow-y-auto p-0">
                {choices.map((e) => (
                  <li key={e.id}>
                    <button
                      type="button"
                      onClick={() => choose(e)}
                      className="flex min-h-12 w-full items-center justify-between gap-2 rounded-lg bg-muted px-3 text-left text-sm font-medium hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/35 focus-visible:outline-none"
                    >
                      <span>{e.name}</span>
                      {e.id === exercise.id && <span className="text-xs text-muted-foreground">This exercise</span>}
                    </button>
                  </li>
                ))}
              </ul>
              {exercises.isError && <ErrorAlert>{errorMessage(exercises.error)}</ErrorAlert>}
              {exercises.isSuccess && choices.length === 0 && <p className="m-0 text-sm text-muted-foreground">No exercises match</p>}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 rounded-lg border bg-background py-1 pr-1 pl-3">
                <span className="text-sm font-semibold">{dest.id === exercise.id ? `${dest.name} (this exercise)` : dest.name}</span>
                <Button type="button" variant="ghost" onClick={() => choose(null)}>
                  Other exercise
                </Button>
              </div>
              <div className="flex flex-col gap-1.5">
                <SectionLabel id={`${id}-t`}>{`In ${dest.name}`}</SectionLabel>
                <RadioGroup.Root value={target ?? ""} onValueChange={setTarget} aria-labelledby={`${id}-t`} className="flex flex-col gap-1.5">
                  {dest.id !== exercise.id && <Option value={OWN} checked={own} title="Keep it as its own variation" />}
                  {dest.variations
                    .filter((v) => v.id !== variation.id)
                    .map((v) => (
                      <Option
                        key={v.id}
                        value={v.id}
                        checked={target === v.id}
                        disabled={mismatch(v)}
                        title={`Merge into ${v.name ?? dest.name}${v.archived ? " (archived)" : ""}`}
                        meta={mismatch(v) ? `Can't combine: it's ${loadText(v)}, this is ${loadText(variation)}` : undefined}
                      />
                    ))}
                </RadioGroup.Root>
              </div>
              {unnamed && (
                <FormField label={`Name the variation ${dest.name} already has`} error={errors.existing_variation_name}>
                  {(c) => <Input {...c} value={existing} maxLength={80} autoComplete="off" onChange={(e) => setExisting(e.target.value)} />}
                </FormField>
              )}
              {own && (
                <FormField label="Name for this variation" description={`Shown as ${dest.name} · ${name.trim() || "…"}`} error={errors.name}>
                  {(c) => <Input {...c} value={name} maxLength={80} autoComplete="off" onChange={(e) => setName(e.target.value)} />}
                </FormField>
              )}
              {target && lost.length > 0 && (
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <Checkbox checked={keep} onCheckedChange={(c) => setKeep(c === true)} />
                  {`Keep counting toward ${groupNames(lost)}`}
                </label>
              )}
            </>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {dest && problem && <p className="m-0 w-full text-meta text-muted-foreground">{problem}</p>}
            <Button type="button" variant="outline" className="h-12 flex-1" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className="h-12 flex-1" disabled={Boolean(problem) || (into && (mine.isPending || theirs.isPending))}>
              Continue
            </Button>
          </div>
        </form>
      </ResponsiveDialog>

      <AlertDialog open={step === "confirm"} onOpenChange={(o) => !o && !move.isPending && setStep("form")}>
        <AlertDialogContent>
          <AlertDialogHeader className="flex-col gap-2">
            <AlertDialogTitle>{into ? `Merge ${oldName} into ${intoName}?` : `Move ${oldName} to ${dest?.name}?`}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="flex flex-col gap-3 text-left">
                <ul className="m-0 list-disc pl-5">
                  <li>{`Its variants, targets, routines and history go to ${into ? intoName : `${dest?.name} · ${name.trim()}`}.`}</li>
                  {combined.map((v) => (
                    <li key={v.id}>{`Both have ${schemeLabel(v)}. They become one, with both histories, and keep ${intoName}'s target: ${variantLabel(v)}.`}</li>
                  ))}
                  {gained.length > 0 && <li>{`${intoName}'s past sets will count toward ${groupNames(gained)} too.`}</li>}
                  {lost.length > 0 && !keep && <li>{`Its past sets stop counting toward ${groupNames(lost)}.`}</li>}
                  {only ? <li>{`${exercise.name} is removed from your library.`}</li> : into && <li>{`${oldName} is removed.`}</li>}
                  <li>Imports still match the old name.</li>
                </ul>
                <p className="m-0 font-semibold text-foreground">This can't be undone.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={move.isPending}>Back</AlertDialogCancel>
            <Button variant="destructive" disabled={move.isPending} onClick={() => move.mutate(undefined, { onError: () => setStep("form") })}>
              {into ? "Merge variation" : "Move variation"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/**
 * How a variation is measured, for the reason it can't be merged.
 *
 * @param v - The variation.
 * @returns E.g. "weighted, weight × reps".
 */
const loadText = (v: Variation) => `${LOAD_LABELS[v.load].toLowerCase()}, ${v.tracking === "duration" ? "timed" : "weight × reps"}`;

/**
 * One answer to "what happens to it there", as a radio button.
 *
 * @param props - Whether it is chosen, its text, and whether it is allowed.
 * @returns The option.
 */
function Option({ value, checked, title, meta, disabled }: { value: string; checked: boolean; title: string; meta?: string; disabled?: boolean }) {
  return (
    <RadioGroup.Item
      value={value}
      disabled={disabled}
      className={cn(
        "flex min-h-12 items-center gap-2.5 rounded-lg border px-3 py-1.5 text-left focus-visible:ring-[3px] focus-visible:ring-ring/35 focus-visible:outline-none disabled:border-dashed disabled:bg-transparent disabled:text-muted-foreground",
        checked ? "border-primary bg-primary/10" : "border-border bg-muted",
      )}
    >
      <span aria-hidden className={cn("size-4 shrink-0 rounded-full border-2", checked ? "border-primary bg-primary" : "border-planned-border")} />
      <span className="flex flex-col">
        <span className="text-sm font-semibold">{title}</span>
        {meta && <span className="text-xs text-muted-foreground">{meta}</span>}
      </span>
    </RadioGroup.Item>
  );
}
