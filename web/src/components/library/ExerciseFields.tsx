import type { MuscleGroup } from "@/api";
import { FormField } from "@/components/FormField";
import { Segmented } from "@/components/Segmented";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { LOAD_HINTS, LOAD_LABELS } from "@/lib/weight";
import type { ExerciseValues } from "./exerciseValues";
import { MuscleGroupPicker } from "./MuscleGroupPicker";

/**
 * The fields of New exercise and Edit exercise (web/AGENTS.md "New exercise"): name, equal muscle
 * groups, then the only variation's tracking, load with a hint, and how-to notes. `trackingLocked`
 * disables tracking once variants exist; `withVariation={false}` hides the variation's fields (an
 * exercise with several variations edits those on each variation).
 *
 * @param props - The values and `onChange`, the muscle groups, the errors by field, and what to
 *   lock or hide.
 * @returns The fields, for a form around them.
 */
export function ExerciseFields({
  value,
  onChange,
  groups,
  errors = {},
  trackingLocked = false,
  withVariation = true,
}: {
  value: ExerciseValues;
  onChange: (v: ExerciseValues) => void;
  groups: MuscleGroup[];
  errors?: Record<string, string>;
  trackingLocked?: boolean;
  withVariation?: boolean;
}) {
  /**
   * Changes one field.
   *
   * @param k - The field.
   * @param v - Its new value.
   */
  const set = <K extends keyof ExerciseValues>(k: K, v: ExerciseValues[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="flex flex-col gap-5">
      <FormField label="Name" error={errors.name}>
        {(c) => <Input {...c} value={value.name} maxLength={80} autoComplete="off" onChange={(e) => set("name", e.target.value)} />}
      </FormField>
      <MuscleGroupPicker groups={groups} value={value.groups} onChange={(g) => set("groups", g)} />
      {withVariation && (
        <>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold">Tracking</span>
            {trackingLocked ? (
              <p className="m-0 text-sm text-muted-foreground">
                {value.tracking === "duration" ? "Duration" : "Weight × reps"} · can't change once the exercise has variants.
              </p>
            ) : (
              <Segmented
                label="Tracking"
                value={value.tracking}
                options={[
                  { value: "weight_reps", label: "Weight × reps" },
                  { value: "duration", label: "Duration" },
                ]}
                onChange={(t) => set("tracking", t)}
                className="self-start"
              />
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold">Load</span>
            <Segmented
              label="Load"
              value={value.load}
              options={(["weighted", "bodyweight", "assisted"] as const).map((l) => ({ value: l, label: LOAD_LABELS[l] }))}
              onChange={(l) => set("load", l)}
              className="self-start"
            />
            <p className="m-0 text-meta text-muted-foreground">{LOAD_HINTS[value.load]}</p>
          </div>
          <FormField label="How to do it (optional)" description="One cue per line. Shown under the exercise name while you log it." error={errors.notes}>
            {(c) => <Textarea {...c} value={value.notes} rows={3} maxLength={4000} onChange={(e) => set("notes", e.target.value)} />}
          </FormField>
        </>
      )}
    </div>
  );
}
