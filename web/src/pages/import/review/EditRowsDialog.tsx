import { useState, type FormEvent, type ReactNode } from "react";
import { errorMessage, useEditImportRows, type ImportRow, type ImportRowChanges, type ImportRowsResult } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
import { Segmented } from "@/components/Segmented";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { amountText, emptyWeight, fitWeight, isSupersetText, readAmount, readWeight, weightText, type AmountDraft, type WeightDraft } from "../rowText";
import { AmountManual, ExerciseSelect, WeightManual } from "./manualFields";

type Mode = "text" | "manual";
const MODES = [
  { value: "text", label: "Text" },
  { value: "manual", label: "Manual" },
] as const satisfies readonly { value: Mode; label: string }[];

type Cells = Required<ImportRowChanges>;
const FIELDS = ["date", "routine", "name", "amount", "weight", "notes"] as const;
const NO_CELLS: Cells = { date: "", routine: "", name: "", amount: "", weight: "", notes: "" };

/** Manual Amount with nothing filled in, so switching to it changes nothing. */
const BLANK_AMOUNT: AmountDraft = { kind: "reps", sets: "", reps: "" };
const amountCell = (d: AmountDraft) => (d.kind === "reps" && !d.sets && !d.reps && !d.failure ? "" : amountText(d));
const weightCell = (d: WeightDraft) => (d.load === "weighted" && d.values.every((v) => !v.trim()) ? "" : weightText(d));

/**
 * Changes one row or many during review. Each column is typed as text in the
 * import grammar or, for Name, Amount, Weight and Date, filled in by hand; the
 * server reads each row again. One row is prefilled and only its changed cells
 * are sent. For many rows every field starts empty and only filled ones change.
 */
export function EditRowsDialog({
  importId,
  rows,
  needsDate,
  onClose,
  onDone,
}: {
  importId: string;
  /** The rows to change, as they are now; at least one. */
  rows: readonly ImportRow[];
  needsDate: boolean;
  onClose: () => void;
  /** Called after a change, with what it did. */
  onDone: (message: string) => void;
}) {
  const edit = useEditImportRows(importId);
  const row = rows.length === 1 ? rows[0] : null;
  const [cells, setCells] = useState<Cells>(() => ({ ...(row?.cells ?? NO_CELLS) }) as Cells);
  const [clearRoutine, setClearRoutine] = useState(false);
  const [clearNotes, setClearNotes] = useState(false);
  const [modes, setModes] = useState<Record<"name" | "amount" | "weight" | "date", Mode>>({
    name: "text",
    amount: "text",
    weight: "text",
    date: "text",
  });
  const [amount, setAmount] = useState<AmountDraft>(() => readAmount(cells.amount) ?? BLANK_AMOUNT);
  const [weight, setWeight] = useState<WeightDraft>(() => readWeight(cells.weight) ?? emptyWeight());
  const superset = isSupersetText(cells.name, cells.amount, cells.weight);
  const supersetRows = row ? 0 : rows.filter((r) => r.members.length > 1 || isSupersetText(r.cells.name, r.cells.amount, r.cells.weight)).length;
  const put = (k: keyof Cells, v: string) => setCells((c) => ({ ...c, [k]: v }));
  const label = row ? `line ${row.line}` : "selected rows";
  const keep = row ? "Optional" : "Leave empty to keep";

  function setAmountDraft(d: AmountDraft) {
    setAmount(d);
    const w = fitWeight(weight, d);
    setWeight(w);
    setCells((c) => ({ ...c, amount: amountCell(d), weight: modes.weight === "manual" ? weightCell(w) : c.weight }));
  }
  function setWeightDraft(d: WeightDraft) {
    const w = fitWeight(d, modes.amount === "manual" ? amount : readAmount(cells.amount));
    setWeight(w);
    put("weight", weightCell(w));
  }
  function switchMode(field: keyof typeof modes, mode: Mode) {
    setModes((m) => ({ ...m, [field]: mode }));
    if (mode !== "manual") return;
    // Text → Manual starts from what was typed when it is a simple form.
    if (field === "amount") setAmountDraft(readAmount(cells.amount) ?? (row && amount === BLANK_AMOUNT ? { kind: "reps", sets: "3", reps: "10" } : amount));
    if (field === "weight") {
      const w = fitWeight(readWeight(cells.weight) ?? weight, readAmount(cells.amount));
      setWeight(w);
      put("weight", weightCell(w));
    }
  }

  function changes(): ImportRowChanges {
    const out: ImportRowChanges = {};
    for (const k of FIELDS) {
      if (needsDate && (k === "date" || k === "routine")) continue;
      if (row ? cells[k] !== row.cells[k] : cells[k].trim() !== "") out[k] = cells[k];
    }
    if (!row && clearRoutine && !needsDate) out.routine = "";
    if (!row && clearNotes) out.notes = "";
    return out;
  }
  const changed = changes();
  const nothing = Object.keys(changed).length === 0;

  function save(e: FormEvent) {
    e.preventDefault();
    if (nothing) {
      if (row) onClose();
      return;
    }
    edit.mutate(
      { lines: rows.map((r) => r.line), changes: changed },
      {
        onSuccess: (res: ImportRowsResult) => {
          if (row) {
            // A row that still can't be read stays open with the new reason.
            if (res.review.rows.find((r) => r.line === row.line)?.status !== "problem") {
              onDone(`Saved line ${row.line}.`);
              onClose();
            }
            return;
          }
          const n = res.still_with_problems;
          onDone(`Updated ${res.changed} row${res.changed === 1 ? "" : "s"}.${n > 0 ? ` ${n} still ${n === 1 ? "has a problem" : "have problems"}.` : ""}`);
          onClose();
        },
      },
    );
  }

  const modeToggle = (field: keyof typeof modes, name: string) => {
    if (field === "date" ? needsDate : superset) return null;
    return <Segmented label={`${name} entry for ${label}`} value={modes[field]} options={MODES} onChange={(m) => switchMode(field, m)} />;
  };
  const manual = (field: keyof typeof modes) => modes[field] === "manual" && (field === "date" ? !needsDate : !superset);

  return (
    <Dialog open onOpenChange={(open) => !open && !edit.isPending && onClose()}>
      <DialogContent className="w-[min(720px,calc(100vw-32px))]">
        <DialogHeader>
          <DialogTitle>{row ? `Edit line ${row.line}` : `Edit ${rows.length} rows`}</DialogTitle>
          <DialogDescription>
            {row ? "Saving reads the row again." : "Only the fields you fill in change."} Your file isn&apos;t changed.
          </DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" noValidate onSubmit={save}>
          {row && <p className="m-0 font-mono text-[13px] break-words whitespace-pre-wrap text-muted-foreground">{row.raw}</p>}
          {row?.problem && <p className="m-0 text-[13px] text-danger-alert-foreground">{row.problem}</p>}
          {supersetRows > 0 && (
            <p role="note" className="m-0 text-[13px] text-danger-alert-foreground">
              {`${supersetRows} of these rows ${supersetRows === 1 ? "is a superset" : "are supersets"}: Name, Amount and Weight replace the whole cell.`}
            </p>
          )}
          {superset && <p className="m-0 text-[13px] text-muted-foreground">Supersets are edited as text: “Curl + Pushdown”, “3x12 ; 3x10”.</p>}
          {needsDate && (
            <p className="m-0 text-[13px] text-muted-foreground">This import has no dates: set its date and routine on the review page.</p>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <CellField name="Date" line={label} toggle={modeToggle("date", "Date")}>
              {manual("date") ? (
                <Input type="date" aria-label={`Date for ${label}`} value={/^\d{4}-\d{2}-\d{2}$/.test(cells.date) ? cells.date : ""} onChange={(e) => put("date", e.target.value)} />
              ) : (
                <Input aria-label={`Date for ${label}`} disabled={needsDate} value={cells.date} maxLength={500} placeholder={row ? "2025-03-14 or 3/14/2025" : keep} onChange={(e) => put("date", e.target.value)} />
              )}
            </CellField>
            <CellField name="Routine" line={label}>
              <Input aria-label={`Routine for ${label}`} disabled={needsDate || clearRoutine} value={cells.routine} maxLength={500} placeholder={keep} onChange={(e) => put("routine", e.target.value)} />
              {!row && <ClearBox text="Clear the routine" disabled={needsDate} checked={clearRoutine} onChange={setClearRoutine} />}
            </CellField>

            <CellField name="Name" line={label} toggle={modeToggle("name", "Name")}>
              {manual("name") ? (
                <ExerciseSelect line={label} value={cells.name} onChange={(v) => put("name", v)} />
              ) : (
                <Input aria-label={`Name for ${label}`} value={cells.name} maxLength={500} placeholder={row ? "Bench Press" : keep} onChange={(e) => put("name", e.target.value)} />
              )}
            </CellField>

            <CellField name="Amount" line={label} toggle={modeToggle("amount", "Amount")}>
              {manual("amount") ? (
                <AmountManual line={label} draft={amount} onChange={setAmountDraft} />
              ) : (
                <Input aria-label={`Amount for ${label}`} value={cells.amount} maxLength={500} placeholder={row ? "3x10, 15x12x12, 3x60s, 12>10>8, 3xF" : keep} onChange={(e) => put("amount", e.target.value)} className="font-mono" />
              )}
            </CellField>

            <CellField name="Weight" line={label} toggle={modeToggle("weight", "Weight")}>
              {manual("weight") ? (
                <WeightManual line={label} draft={weight} onChange={setWeightDraft} />
              ) : (
                <Input aria-label={`Weight for ${label}`} value={cells.weight} maxLength={500} placeholder={row ? "135, BW + 25, 5 pound assist, 40>30>20" : keep} onChange={(e) => put("weight", e.target.value)} className="font-mono" />
              )}
            </CellField>

            <CellField name="Notes" line={label}>
              <Input aria-label={`Notes for ${label}`} disabled={clearNotes} value={cells.notes} maxLength={500} placeholder={keep} onChange={(e) => put("notes", e.target.value)} />
              {!row && <ClearBox text="Clear the note" checked={clearNotes} onChange={setClearNotes} />}
            </CellField>
          </div>

          {edit.isError && <ErrorAlert>{errorMessage(edit.error)}</ErrorAlert>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={edit.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={edit.isPending || (!row && nothing)}>
              {row ? `Save line ${row.line}` : `Apply to ${rows.length} rows`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CellField({ name, line, toggle, children }: { name: string; line: string; toggle?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5" aria-label={`${name} for ${line}`} role="group">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold">{name}</span>
        {toggle}
      </div>
      {children}
    </div>
  );
}

function ClearBox({ text, checked, disabled, onChange }: { text: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
      <Checkbox checked={checked} disabled={disabled} onCheckedChange={(v) => onChange(v === true)} />
      {text}
    </label>
  );
}
