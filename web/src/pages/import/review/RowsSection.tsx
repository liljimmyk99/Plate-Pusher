import { useState } from "react";
import { errorMessage, useImportRowsAction, useImportRowsBusy, type ImportReview, type ImportRowsAction, type ImportRowsResult } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
import { SectionCard } from "@/components/SectionCard";
import { EditRowsDialog } from "./EditRowsDialog";
import { HistoryControls } from "./HistoryControls";
import { RowFilters } from "./RowFilters";
import { RowsTable } from "./RowsTable";
import { filterRows, selectRows, toggleLine, toggleRows, type Selection, type StatusFilter } from "./selection";
import { SelectionBar } from "./SelectionBar";

const DONE: Record<ImportRowsAction["action"], (rows: string) => string> = {
  /**
   * Says rows were skipped.
   *
   * @param rows - How many, in words.
   * @returns The sentence.
   */
  skip: (rows) => `Skipped ${rows}.`,
  /**
   * Says rows were restored.
   *
   * @param rows - How many, in words.
   * @returns The sentence.
   */
  restore: (rows) => `Restored ${rows}.`,
  /**
   * Says rows went back to the file's cells.
   *
   * @param rows - How many, in words.
   * @returns The sentence.
   */
  revert: (rows) => `Reverted ${rows} to the file.`,
  /**
   * Says a step was undone.
   *
   * @param rows - How many rows, in words.
   * @returns The sentence.
   */
  undo: (rows) => `Undone: ${rows} changed back.`,
  /**
   * Says a step was redone.
   *
   * @param rows - How many rows, in words.
   * @returns The sentence.
   */
  redo: (rows) => `Redone: ${rows} changed again.`,
};

/**
 * What a row action did, for the live region.
 *
 * @param action - The action.
 * @param res - The server's answer.
 * @returns The announcement, with how many rows still have a problem.
 */
function outcome(action: ImportRowsAction["action"], res: ImportRowsResult): string {
  if (res.changed === 0) return "No rows needed changing.";
  const n = res.still_with_problems;
  const problems = action === "skip" || n === 0 ? "" : ` ${n} ${n === 1 ? "has a problem" : "have problems"}.`;
  return DONE[action](`${res.changed} row${res.changed === 1 ? "" : "s"}`) + problems;
}

/**
 * The review's rows: filter, search, select, edit, skip, revert, and undo.
 *
 * @param props - The import's review.
 * @returns The section.
 */
export function RowsSection({ review }: { review: ImportReview }) {
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState<Selection>(new Set<number>());
  const [editing, setEditing] = useState<readonly number[] | null>(null); // the lines in the dialog
  const [announcement, setAnnouncement] = useState("");
  const rowsAction = useImportRowsAction(review.import.id);
  const busy = useImportRowsBusy(review.import.id);
  const shown = filterRows(review.rows, status, search);
  const shownSelected = shown.filter((r) => selection.has(r.line)).length;
  const editRows = editing ? review.rows.filter((r) => editing.includes(r.line)) : [];

  /**
   * Changes the selection, and clears the last announcement, which was about the old one.
   *
   * @param next - The new selection.
   */
  function select(next: Selection) {
    setSelection(next);
    setAnnouncement("");
  }

  /**
   * Runs a row action and announces what it did.
   *
   * @param v - The action.
   */
  function run(v: ImportRowsAction) {
    setAnnouncement(""); // so the same message twice is announced twice
    rowsAction.mutate(v, { onSuccess: (res) => setAnnouncement(outcome(v.action, res)) });
  }
  /**
   * Runs an action on the selected rows.
   *
   * @param action - The action.
   */
  const runSelected = (action: "skip" | "restore" | "revert") => run({ action, lines: [...selection] });

  return (
    <SectionCard
      title="Rows"
      description="Each line of your file beside how it was read. Edit any that are wrong, or skip any to leave out. Skipped rows and rows with a problem are not imported."
      flush
    >
      <div className="flex flex-col gap-3 px-5">
        <HistoryControls
          importId={review.import.id}
          history={review.history}
          busy={busy}
          onUndo={() => run({ action: "undo" })}
          onRedo={() => run({ action: "redo" })}
        />
        <RowFilters rows={review.rows} status={status} search={search} onStatus={setStatus} onSearch={setSearch} />
        <SelectionBar
          count={selection.size}
          hidden={selection.size - shownSelected}
          matching={shown.length}
          allMatchingSelected={shownSelected === shown.length}
          announcement={announcement}
          onSelectMatching={() => select(selectRows(selection, shown))}
          onEdit={() => {
            setAnnouncement("");
            rowsAction.reset();
            setEditing([...selection]);
          }}
          busy={busy}
          onSkip={() => runSelected("skip")}
          onRestore={() => runSelected("restore")}
          onRevert={() => runSelected("revert")}
          onClear={() => select(new Set())}
        />
        {rowsAction.isError && <ErrorAlert>{errorMessage(rowsAction.error)}</ErrorAlert>}
      </div>
      <RowsTable
        rows={shown}
        selection={selection}
        onToggle={(line) => select(toggleLine(selection, line))}
        onToggleShown={() => select(toggleRows(selection, shown))}
        onEdit={(line) => {
          setAnnouncement("");
          rowsAction.reset();
          setEditing([line]);
        }}
      />
      {shown.length === 0 && <p className="m-0 px-5 text-muted-foreground">No rows match. Change the filter or search.</p>}
      {editRows.length > 0 && (
        <EditRowsDialog
          importId={review.import.id}
          rows={editRows}
          needsDate={review.needs_date}
          onClose={() => setEditing(null)}
          onDone={setAnnouncement}
        />
      )}
    </SectionCard>
  );
}
