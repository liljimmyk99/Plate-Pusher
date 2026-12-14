import { useState } from "react";
import type { ImportReview } from "@/api";
import { SectionCard } from "@/components/SectionCard";
import { EditRowsDialog } from "./EditRowsDialog";
import { RowFilters } from "./RowFilters";
import { RowsTable } from "./RowsTable";
import { filterRows, selectRows, toggleLine, toggleRows, type Selection, type StatusFilter } from "./selection";
import { SelectionBar } from "./SelectionBar";

/** The review's rows: filter, search, select, and edit one or many. */
export function RowsSection({ review }: { review: ImportReview }) {
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState<Selection>(new Set<number>());
  const [editing, setEditing] = useState<readonly number[] | null>(null); // the lines in the dialog
  const [announcement, setAnnouncement] = useState("");
  const shown = filterRows(review.rows, status, search);
  const shownSelected = shown.filter((r) => selection.has(r.line)).length;
  const editRows = editing ? review.rows.filter((r) => editing.includes(r.line)) : [];

  function select(next: Selection) {
    setSelection(next);
    setAnnouncement("");
  }

  return (
    <SectionCard
      title="Rows"
      description="Each line of your file beside how it was read. Edit any that are wrong. Rows with a problem are not imported."
      flush
    >
      <div className="flex flex-col gap-3 px-5">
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
            setEditing([...selection]);
          }}
          onClear={() => select(new Set())}
        />
      </div>
      <RowsTable
        rows={shown}
        selection={selection}
        onToggle={(line) => select(toggleLine(selection, line))}
        onToggleShown={() => select(toggleRows(selection, shown))}
        onEdit={(line) => {
          setAnnouncement("");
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
