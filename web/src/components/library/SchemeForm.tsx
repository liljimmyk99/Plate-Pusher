import { Plus, X } from "lucide-react";
import type { Variation } from "@/api";
import { FailureToggle } from "@/components/FailureToggle";
import { Segmented } from "@/components/Segmented";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { weightFieldLabel } from "@/lib/weight";
import { sameRepsLessWeight, sameWeightFewerReps, type SchemeDraft } from "./schemeDraft";

const numField = "h-11 w-20 text-center font-semibold tabular-nums";

/**
 * Sets, reps and target load for a new scheme: a Straight / Drop set toggle (drop sets are weight ×
 * reps only), then sets × reps @ target, timed sets, or a list of drop steps with quick fills.
 * There is no direction rule.
 *
 * @param props - The variation's tracking and load, the draft and `onChange`.
 * @returns The fields, for a form around them.
 */
export function SchemeForm({
  exercise,
  value,
  onChange,
}: {
  exercise: Pick<Variation, "tracking" | "load"> & { name: string };
  value: SchemeDraft;
  onChange: (d: SchemeDraft) => void;
}) {
  /**
   * Changes one field of the draft.
   *
   * @param k - The field.
   * @param v - Its new value.
   */
  const set = <K extends keyof SchemeDraft>(k: K, v: SchemeDraft[K]) => onChange({ ...value, [k]: v });
  /**
   * Changes one field of one drop step.
   *
   * @param i - The step's index.
   * @param k - The field.
   * @param v - Its new text.
   */
  const setStep = (i: number, k: "reps" | "weight", v: string) =>
    set("steps", value.steps.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  const wlabel = weightFieldLabel(exercise.load);
  const timed = exercise.tracking === "duration";
  return (
    <div className="flex flex-col gap-3">
      {!timed && (
        <Segmented
          label="Style"
          value={value.style}
          options={[
            { value: "straight", label: "Straight" },
            { value: "drop", label: "Drop set" },
          ]}
          // A drop set is usually done once: untouched default sets follow the style.
          onChange={(s) =>
            onChange({ ...value, style: s, sets: s === "drop" && value.sets === "3" ? "1" : s === "straight" && value.sets === "1" ? "3" : value.sets })
          }
          className="self-start"
        />
      )}
      {timed ? (
        <div className="flex flex-wrap items-end gap-2">
          <NumberField label="Sets" value={value.sets} onChange={(v) => set("sets", v)} />
          <span className="pb-3 text-muted-foreground">×</span>
          <NumberField label="Seconds" value={value.failure ? "" : value.seconds} onChange={(v) => set("seconds", v)} inputMode="numeric" wide info disabled={value.failure} />
          <FailureToggle pressed={!!value.failure} label="every set" onChange={(f) => set("failure", f)} className="h-11" />
        </div>
      ) : value.style === "straight" ? (
        <div className="flex flex-wrap items-end gap-2">
          <NumberField label="Sets" value={value.sets} onChange={(v) => set("sets", v)} />
          <span className="pb-3 text-muted-foreground">×</span>
          <NumberField label="Reps" value={value.failure ? "" : value.reps} onChange={(v) => set("reps", v)} disabled={value.failure} />
          <FailureToggle pressed={!!value.failure} label="every set" onChange={(f) => set("failure", f)} className="h-11" />
          <span className="pb-3 text-muted-foreground">@</span>
          <NumberField label={wlabel} value={value.weight} onChange={(v) => set("weight", v)} inputMode="decimal" wide info />
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <NumberField label="Sets" value={value.sets} onChange={(v) => set("sets", v)} />
          {value.steps.map((s, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <span className="w-14 text-meta text-muted-foreground tabular-nums">{`Step ${i + 1}`}</span>
              <Input aria-label={`Reps, step ${i + 1}`} inputMode="numeric" value={s.failure ? "" : s.reps} placeholder={s.failure ? "F" : undefined} disabled={s.failure} onChange={(e) => setStep(i, "reps", e.target.value)} className={numField} />
              <FailureToggle
                pressed={!!s.failure}
                label={`step ${i + 1}`}
                onChange={(failure) => set("steps", value.steps.map((x, j) => (j === i ? { ...x, failure } : x)))}
                className="h-11"
              />
              <span className="text-muted-foreground">@</span>
              <Input aria-label={`Weight, step ${i + 1}`} inputMode="decimal" placeholder="lb" value={s.weight} onChange={(e) => setStep(i, "weight", e.target.value)} className={`${numField} w-24`} />
              {value.steps.length > 2 && (
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove step ${i + 1}`} onClick={() => set("steps", value.steps.filter((_, j) => j !== i))}>
                  <X aria-hidden />
                </Button>
              )}
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {value.steps.length < 10 && (
              <Button type="button" variant="outline" size="sm" className="border-dashed" onClick={() => set("steps", [...value.steps, { reps: value.steps.at(-1)?.reps ?? "", weight: "" }])}>
                <Plus aria-hidden /> Step
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={() => set("steps", sameRepsLessWeight(value.steps))}>
              Same reps, less weight
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => set("steps", sameWeightFewerReps(value.steps))}>
              Same weight, fewer reps
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * A small labelled number box; disabled, it shows "F" for failure.
 *
 * @param props - The label, the text and `onChange`, and the look (`info` colours a target blue).
 * @returns The box.
 */
function NumberField({
  label,
  value,
  onChange,
  inputMode = "numeric",
  wide = false,
  info = false,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  inputMode?: "numeric" | "decimal";
  wide?: boolean;
  info?: boolean;
  disabled?: boolean;
}) {
  return (
    <label className={`flex flex-col gap-1.5 text-xs font-semibold ${info ? "text-info" : "text-muted-foreground"}`}>
      {label}
      <Input inputMode={inputMode} value={value} disabled={disabled} placeholder={disabled ? "F" : undefined} onChange={(e) => onChange(e.target.value)} className={`${numField} ${wide ? "w-28" : ""}`} />
    </label>
  );
}
