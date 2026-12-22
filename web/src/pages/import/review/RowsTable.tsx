import type { ImportRow } from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { describeMember } from "@/lib/importText";
import type { Selection } from "./selection";

/** Your file, what was read, and the status: side by side, stacked at phone width. */
const COLUMNS = "grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_9rem] md:gap-4";

/**
 * Every row of the file in one list. Those three parts share one cell so the checkbox and Edit stay
 * on screen at phone width.
 *
 * @param props - The rows shown, the selection, and what the checkboxes and Edit call.
 * @returns The table.
 */
export function RowsTable({
  rows,
  selection,
  onToggle,
  onToggleShown,
  onEdit,
}: {
  rows: readonly ImportRow[];
  selection: Selection;
  onToggle: (line: number) => void;
  onToggleShown: () => void;
  onEdit: (line: number) => void;
}) {
  const selected = rows.filter((r) => selection.has(r.line)).length;
  return (
    <Table aria-label="Rows" className="table-fixed">
      <TableHeader>
        <TableRow>
          <TableHead className="w-14 pl-2">
            <label className="flex size-11 cursor-pointer items-center justify-center">
              <Checkbox
                aria-label="Select all rows shown"
                checked={selected === 0 ? false : selected === rows.length ? true : "indeterminate"}
                disabled={rows.length === 0}
                onCheckedChange={onToggleShown}
              />
            </label>
          </TableHead>
          <TableHead>
            <span className={COLUMNS}>
              <span>Your file</span>
              <span className="max-md:sr-only">Read as</span>
              <span className="max-md:sr-only">Status</span>
            </span>
          </TableHead>
          <TableHead className="w-20 pr-3">
            <span className="sr-only">Edit</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.line} data-state={selection.has(r.line) ? "selected" : undefined}>
            <TableCell className="pl-2 align-top">
              <label className="flex size-11 cursor-pointer items-center justify-center">
                <Checkbox aria-label={`Select line ${r.line}`} checked={selection.has(r.line)} onCheckedChange={() => onToggle(r.line)} />
              </label>
            </TableCell>
            <TableCell className="align-top whitespace-normal">
              <div className={COLUMNS}>
                <span className="min-w-0 font-mono text-meta break-words whitespace-pre-wrap">{r.raw}</span>
                <ReadAs row={r} />
                <span className="flex flex-wrap content-start gap-1.5">
                  {r.status === "problem" ? (
                    <Badge variant="destructive">Problem</Badge>
                  ) : r.status === "skipped" ? (
                    <Badge variant="archived">Skipped</Badge>
                  ) : (
                    <Badge variant="outline">Ready</Badge>
                  )}
                  {r.edited && <Badge variant="info">Edited</Badge>}
                </span>
              </div>
            </TableCell>
            <TableCell className="pr-3 text-right align-top">
              <Button variant="ghost" aria-label={`Edit line ${r.line}`} onClick={() => onEdit(r.line)}>
                Edit
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/**
 * What the parser made of a row: its problem or its members, then its date and routine.
 *
 * @param props - The row.
 * @returns The list.
 */
function ReadAs({ row }: { row: ImportRow }) {
  return (
    <ul className="m-0 flex min-w-0 list-none flex-col gap-1 p-0 break-words">
      {row.problem && <li className="text-danger-alert-foreground">{row.problem}</li>}
      {row.members.map((m, i) => (
        <li key={i}>
          <span className="font-medium">{m.name}</span>
          {" · "}
          {describeMember(m)}
          {m.style === "drop" && (
            <>
              {" "}
              <Badge variant="drop">Drop set</Badge>
            </>
          )}
          {m.notes.length > 0 && <span className="text-muted-foreground">{` · ${m.notes.join("; ")}`}</span>}
        </li>
      ))}
      {row.members.length > 1 && (
        <li>
          <Badge variant="superset">Superset</Badge>
        </li>
      )}
      {row.date && <li className="text-meta text-muted-foreground">{row.date + (row.routine ? ` · ${row.routine}` : "")}</li>}
    </ul>
  );
}
