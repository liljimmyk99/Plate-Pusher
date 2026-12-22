/** The manual-entry controls of the edit dialog; they only write grammar text (rowText.ts). */
import { useExercises } from "@/api";
import { FailureToggle } from "@/components/FailureToggle";
import { Segmented } from "@/components/Segmented";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LOAD_LABELS, type LoadType } from "@/lib/weight";
import type { AmountDraft, WeightDraft } from "../rowText";

/**
 * Picks an exercise from the library; a name that isn't in it shows as the placeholder.
 *
 * @param props - Which row it is for, the Name cell's text and `onChange`.
 * @returns The select.
 */
export function ExerciseSelect({ line, value, onChange }: { line: string; value: string; onChange: (name: string) => void }) {
  const exercises = useExercises();
  const list = exercises.data ?? [];
  const current = list.find((e) => e.name.toLowerCase() === value.trim().toLowerCase());
  return (
    <Select value={current?.name ?? ""} onValueChange={onChange}>
      <SelectTrigger aria-label={`Exercise for ${line}`} className="w-full">
        <SelectValue placeholder={value.trim() ? `${value.trim()} (not in your library)` : "Choose an exercise…"} />
      </SelectTrigger>
      <SelectContent>
        {list.map((e) => (
          <SelectItem key={e.id} value={e.name}>
            {e.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const AMOUNT_KINDS = [
  { value: "reps", label: "Sets × reps" },
  { value: "drop", label: "Drop set" },
  { value: "timed", label: "Timed" },
] as const satisfies readonly { value: AmountDraft["kind"]; label: string }[];

/**
 * A small box that takes digits only.
 *
 * @param props - Its label, text and `onChange`.
 * @returns The box.
 */
function NumberBox({ label, value, onChange, className }: { label: string; value: string; onChange: (v: string) => void; className?: string }) {
  return (
    <Input
      aria-label={label}
      inputMode="numeric"
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, ""))}
      className={className ?? "w-20"}
    />
  );
}

/**
 * Manual entry for the Amount cell: sets × reps, drop steps or timed sets.
 *
 * @param props - Which row it is for, the entry and `onChange`.
 * @returns The controls.
 */
export function AmountManual({ line, draft, onChange }: { line: string; draft: AmountDraft; onChange: (d: AmountDraft) => void }) {
  /**
   * Switches the kind of amount, starting it with common numbers.
   *
   * @param k - The kind.
   */
  function kind(k: AmountDraft["kind"]) {
    if (k === draft.kind) return;
    if (k === "reps") onChange({ kind: "reps", sets: "3", reps: "10" });
    if (k === "timed") onChange({ kind: "timed", sets: "3", seconds: "60" });
    if (k === "drop") onChange({ kind: "drop", steps: ["12", "10", "8"] });
  }
  return (
    <div className="flex flex-col gap-2">
      <Segmented label={`Amount kind for ${line}`} value={draft.kind} options={AMOUNT_KINDS} onChange={kind} />
      {draft.kind === "reps" && (
        <div className="flex items-center gap-2">
          <NumberBox label={`Sets for ${line}`} value={draft.sets} onChange={(sets) => onChange({ ...draft, sets })} />
          <span aria-hidden>×</span>
          <NumberBox label={`Reps for ${line}`} value={draft.reps} onChange={(reps) => onChange({ ...draft, reps })} />
          <span className="text-meta text-muted-foreground">reps</span>
          <FailureToggle
            pressed={!!draft.failure}
            label={`sets for ${line}`}
            // To failure the count is optional: the planned reps aren't what was reached.
            onChange={(failure) => onChange({ ...draft, failure, reps: failure || !draft.sets ? "" : "10" })}
            className="h-11"
          />
        </div>
      )}
      {draft.kind === "timed" && (
        <div className="flex items-center gap-2">
          <NumberBox label={`Sets for ${line}`} value={draft.sets} onChange={(sets) => onChange({ ...draft, sets })} />
          <span aria-hidden>×</span>
          <NumberBox label={`Seconds for ${line}`} value={draft.seconds} onChange={(seconds) => onChange({ ...draft, seconds })} />
          <span className="text-meta text-muted-foreground">seconds</span>
          <FailureToggle
            pressed={!!draft.failure}
            label={`sets for ${line}`}
            onChange={(failure) => onChange({ ...draft, failure, seconds: failure || !draft.sets ? "" : "60" })}
            className="h-11"
          />
        </div>
      )}
      {draft.kind === "drop" && (
        <div className="flex flex-wrap items-center gap-2">
          {draft.steps.map((s, i) => (
            <span key={i} className="flex items-center gap-1">
              {i > 0 && <span aria-hidden className="text-muted-foreground">→</span>}
              <NumberBox
                label={`Step ${i + 1} reps for ${line}`}
                value={s.replace(/F/g, "")}
                className="w-16"
                onChange={(v) => onChange({ kind: "drop", steps: draft.steps.map((x, j) => (j === i ? `${v}${s.includes("F") ? "F" : ""}` : x)) })}
              />
              <FailureToggle
                pressed={s.includes("F")}
                label={`step ${i + 1} for ${line}`}
                onChange={(f) => onChange({ kind: "drop", steps: draft.steps.map((x, j) => (j === i ? (f ? "F" : "10") : x)) })}
                className="h-11 w-11"
              />
            </span>
          ))}
          <Button type="button" variant="outline" className="h-11" onClick={() => onChange({ kind: "drop", steps: [...draft.steps, draft.steps.at(-1) ?? ""] })} disabled={draft.steps.length >= 10}>
            Add step
          </Button>
          <Button type="button" variant="ghost" className="h-11" onClick={() => onChange({ kind: "drop", steps: draft.steps.slice(0, -1) })} disabled={draft.steps.length <= 2}>
            Remove step
          </Button>
        </div>
      )}
    </div>
  );
}

const LOADS = (["weighted", "bodyweight", "assisted"] as const).map((value) => ({ value, label: LOAD_LABELS[value] }));

/**
 * Manual entry for the Weight cell: a load type, and one weight or one per drop step.
 *
 * @param props - Which row it is for, the entry and `onChange`.
 * @returns The controls.
 */
export function WeightManual({ line, draft, onChange }: { line: string; draft: WeightDraft; onChange: (d: WeightDraft) => void }) {
  const unit = draft.load === "bodyweight" ? "lb added" : draft.load === "assisted" ? "lb assistance" : "lb";
  return (
    <div className="flex flex-col gap-2">
      <Segmented label={`Load for ${line}`} value={draft.load} options={LOADS} onChange={(load: LoadType) => onChange({ load, values: [draft.values[0] ?? ""] })} />
      <div className="flex flex-wrap items-center gap-2">
        {draft.values.map((v, i) => (
          <span key={i} className="flex items-center gap-1">
            {i > 0 && <span aria-hidden className="text-muted-foreground">→</span>}
            <Input
              aria-label={draft.values.length > 1 ? `Step ${i + 1} weight for ${line}` : `Weight in pounds for ${line}`}
              inputMode="decimal"
              value={v}
              placeholder={draft.load === "bodyweight" ? "0" : ""}
              onChange={(e) => onChange({ ...draft, values: draft.values.map((x, j) => (j === i ? e.target.value.replace(/[^\d.]/g, "") : x)) })}
              className="w-20"
            />
          </span>
        ))}
        <span className="text-meta text-muted-foreground">{unit}</span>
      </div>
    </div>
  );
}
