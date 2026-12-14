import { useState, type ReactNode } from "react";
import { errorMessage, useExercises, useUpdateImportRow, type ImportRow, type ImportRowEdit } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
import { FailureToggle } from "@/components/FailureToggle";
import { Segmented } from "@/components/Segmented";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LOAD_LABELS, type LoadType } from "@/lib/weight";
import {
  amountText,
  emptyAmount,
  emptyWeight,
  fitWeight,
  isSupersetText,
  readAmount,
  readWeight,
  weightText,
  type AmountDraft,
  type WeightDraft,
} from "./rowText";

type Mode = "text" | "manual";
const MODES = [
  { value: "text", label: "Text" },
  { value: "manual", label: "Manual" },
] as const satisfies readonly { value: Mode; label: string }[];

type Cells = Required<ImportRowEdit>;

/**
 * Fixes or changes one import row during review. Each column is typed as text
 * in the import grammar or, for Name, Amount, Weight and Date, filled in by
 * hand; manual entry only writes the grammar text, and the server reads the
 * row again (rowText.ts). Superset rows are edited as text.
 */
export function RowEditor({
  importId,
  row,
  needsDate,
  onClose,
}: {
  importId: string;
  row: ImportRow;
  needsDate: boolean;
  onClose: () => void;
}) {
  const update = useUpdateImportRow(importId);
  const [cells, setCells] = useState<Cells>({ ...row.cells });
  const [modes, setModes] = useState<Record<"name" | "amount" | "weight" | "date", Mode>>({
    name: "text",
    amount: "text",
    weight: "text",
    date: "text",
  });
  const [amount, setAmount] = useState<AmountDraft>(() => readAmount(row.cells.amount) ?? emptyAmount());
  const [weight, setWeight] = useState<WeightDraft>(() => readWeight(row.cells.weight) ?? emptyWeight());
  const superset = isSupersetText(cells.name, cells.amount, cells.weight);
  const put = (k: keyof Cells, v: string) => setCells((c) => ({ ...c, [k]: v }));
  const label = `line ${row.line}`;

  function setAmountDraft(d: AmountDraft) {
    setAmount(d);
    const w = fitWeight(weight, d);
    setWeight(w);
    setCells((c) => ({ ...c, amount: amountText(d), weight: modes.weight === "manual" ? weightText(w) : c.weight }));
  }
  function setWeightDraft(d: WeightDraft) {
    const w = fitWeight(d, modes.amount === "manual" ? amount : readAmount(cells.amount));
    setWeight(w);
    put("weight", weightText(w));
  }
  function switchMode(field: keyof typeof modes, mode: Mode) {
    setModes((m) => ({ ...m, [field]: mode }));
    if (mode !== "manual") return;
    // Text → Manual starts from what was typed when it is a simple form.
    if (field === "amount") setAmountDraft(readAmount(cells.amount) ?? amount);
    if (field === "weight") {
      const w = fitWeight(readWeight(cells.weight) ?? weight, readAmount(cells.amount));
      setWeight(w);
      put("weight", weightText(w));
    }
  }

  function save() {
    update.mutate(
      { line: row.line, cells },
      {
        onSuccess: (review) => {
          if (review.rows.find((r) => r.line === row.line)?.status === "ok") onClose();
        },
      },
    );
  }

  const modeToggle = (field: keyof typeof modes, name: string) =>
    !superset || field === "date" ? (
      <Segmented
        label={`${name} entry for ${label}`}
        value={modes[field]}
        options={MODES}
        onChange={(m) => switchMode(field, m)}
        className="h-8"
      />
    ) : null;
  const manual = (field: keyof typeof modes) => modes[field] === "manual" && (field === "date" || !superset);

  return (
    <div className="flex flex-col gap-4 rounded-lg border bg-background p-4" aria-label={`Edit ${label}`} role="group">
      <p className="m-0 font-mono text-[13px] whitespace-pre-wrap text-muted-foreground">{row.raw}</p>
      {row.status === "problem" && row.problem && <p className="m-0 text-[13px] text-danger-alert-foreground">{row.problem}</p>}
      {superset && <p className="m-0 text-[13px] text-muted-foreground">Supersets are edited as text: “Curl + Pushdown”, “3x12 ; 3x10”.</p>}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {!needsDate && (
          <CellField name="Date" line={label} toggle={modeToggle("date", "Date")}>
            {manual("date") ? (
              <Input type="date" aria-label={`Date for ${label}`} value={/^\d{4}-\d{2}-\d{2}$/.test(cells.date) ? cells.date : ""} onChange={(e) => put("date", e.target.value)} />
            ) : (
              <Input aria-label={`Date for ${label}`} value={cells.date} maxLength={500} placeholder="2025-03-14 or 3/14/2025" onChange={(e) => put("date", e.target.value)} />
            )}
          </CellField>
        )}
        {!needsDate && (
          <CellField name="Routine" line={label}>
            <Input aria-label={`Routine for ${label}`} value={cells.routine} maxLength={500} placeholder="Optional" onChange={(e) => put("routine", e.target.value)} />
          </CellField>
        )}

        <CellField name="Name" line={label} toggle={modeToggle("name", "Name")}>
          {manual("name") ? (
            <ExerciseSelect line={label} value={cells.name} onChange={(v) => put("name", v)} />
          ) : (
            <Input aria-label={`Name for ${label}`} value={cells.name} maxLength={500} placeholder="Bench Press" onChange={(e) => put("name", e.target.value)} />
          )}
        </CellField>

        <CellField name="Amount" line={label} toggle={modeToggle("amount", "Amount")}>
          {manual("amount") ? (
            <AmountManual line={label} draft={amount} onChange={setAmountDraft} />
          ) : (
            <Input aria-label={`Amount for ${label}`} value={cells.amount} maxLength={500} placeholder="3x10, 15x12x12, 3x60s, 12>10>8, 3xF" onChange={(e) => put("amount", e.target.value)} className="font-mono" />
          )}
        </CellField>

        <CellField name="Weight" line={label} toggle={modeToggle("weight", "Weight")}>
          {manual("weight") ? (
            <WeightManual line={label} draft={weight} onChange={setWeightDraft} />
          ) : (
            <Input aria-label={`Weight for ${label}`} value={cells.weight} maxLength={500} placeholder="135, BW + 25, 5 pound assist, 40>30>20" onChange={(e) => put("weight", e.target.value)} className="font-mono" />
          )}
        </CellField>

        <CellField name="Notes" line={label}>
          <Input aria-label={`Notes for ${label}`} value={cells.notes} maxLength={500} placeholder="Optional" onChange={(e) => put("notes", e.target.value)} />
        </CellField>
      </div>

      {update.isError && <ErrorAlert>{errorMessage(update.error)}</ErrorAlert>}
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={save} disabled={update.isPending}>
          {`Save line ${row.line}`}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <span className="text-[13px] text-muted-foreground">Saving reads the row again. Your file isn&apos;t changed.</span>
      </div>
    </div>
  );
}

function CellField({ name, line, toggle, children }: { name: string; line: string; toggle?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5" aria-label={`${name} for ${line}`} role="group">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <span className="text-sm font-semibold">{name}</span>
        {toggle}
      </div>
      {children}
    </div>
  );
}

function ExerciseSelect({ line, value, onChange }: { line: string; value: string; onChange: (name: string) => void }) {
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

function AmountManual({ line, draft, onChange }: { line: string; draft: AmountDraft; onChange: (d: AmountDraft) => void }) {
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
          <span className="text-[13px] text-muted-foreground">reps</span>
          <FailureToggle
            pressed={!!draft.failure}
            label={`sets for ${line}`}
            // To failure the count is optional: the planned reps aren't what was reached.
            onChange={(failure) => onChange({ ...draft, failure, reps: failure ? "" : "10" })}
            className="h-9"
          />
        </div>
      )}
      {draft.kind === "timed" && (
        <div className="flex items-center gap-2">
          <NumberBox label={`Sets for ${line}`} value={draft.sets} onChange={(sets) => onChange({ ...draft, sets })} />
          <span aria-hidden>×</span>
          <NumberBox label={`Seconds for ${line}`} value={draft.seconds} onChange={(seconds) => onChange({ ...draft, seconds })} />
          <span className="text-[13px] text-muted-foreground">seconds</span>
          <FailureToggle
            pressed={!!draft.failure}
            label={`sets for ${line}`}
            onChange={(failure) => onChange({ ...draft, failure, seconds: failure ? "" : "60" })}
            className="h-9"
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
                className="h-9 w-9"
              />
            </span>
          ))}
          <Button variant="outline" size="sm" onClick={() => onChange({ kind: "drop", steps: [...draft.steps, draft.steps.at(-1) ?? ""] })} disabled={draft.steps.length >= 10}>
            Add step
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onChange({ kind: "drop", steps: draft.steps.slice(0, -1) })} disabled={draft.steps.length <= 2}>
            Remove step
          </Button>
        </div>
      )}
    </div>
  );
}

const LOADS = (["weighted", "bodyweight", "assisted"] as const).map((value) => ({ value, label: LOAD_LABELS[value] }));

function WeightManual({ line, draft, onChange }: { line: string; draft: WeightDraft; onChange: (d: WeightDraft) => void }) {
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
        <span className="text-[13px] text-muted-foreground">{unit}</span>
      </div>
    </div>
  );
}
