/**
 * Filtering and selecting review rows. The review holds every row, so both are
 * done here and requests name rows by line number.
 */
import type { ImportRow } from "@/api";

export type StatusFilter = "all" | "ok" | "problem" | "edited" | "skipped";

export const STATUS_FILTERS: readonly { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "ok", label: "Ready" },
  { value: "problem", label: "Problem" },
  { value: "edited", label: "Edited" },
  { value: "skipped", label: "Skipped" },
];

export function hasStatus(r: ImportRow, status: StatusFilter): boolean {
  if (status === "all") return true;
  if (status === "edited") return r.edited;
  return r.status === status;
}

/** The rows with the status whose raw line or a cell contains the text. */
export function filterRows(rows: readonly ImportRow[], status: StatusFilter, search: string): ImportRow[] {
  const q = search.trim().toLowerCase();
  return rows.filter(
    (r) => hasStatus(r, status) && (q === "" || [r.raw, ...Object.values(r.cells)].some((v) => v.toLowerCase().includes(q))),
  );
}

/** The picked rows, by line. A row stays picked when a filter hides it. */
export type Selection = ReadonlySet<number>;

export function toggleLine(s: Selection, line: number): Selection {
  const next = new Set(s);
  if (!next.delete(line)) next.add(line);
  return next;
}

export function selectRows(s: Selection, rows: readonly ImportRow[]): Selection {
  return new Set([...s, ...rows.map((r) => r.line)]);
}

/** Selects every one of the rows or, when all are already selected, unselects them. */
export function toggleRows(s: Selection, rows: readonly ImportRow[]): Selection {
  if (!rows.every((r) => s.has(r.line))) return selectRows(s, rows);
  const next = new Set(s);
  for (const r of rows) next.delete(r.line);
  return next;
}
