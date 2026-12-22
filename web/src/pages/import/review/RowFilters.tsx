import type { ImportRow } from "@/api";
import { Segmented } from "@/components/Segmented";
import { Input } from "@/components/ui/input";
import { hasStatus, STATUS_FILTERS, type StatusFilter } from "./selection";

/**
 * Status chips (with how many rows each holds) and a text search.
 *
 * @param props - Every row, the filters, and their callbacks.
 * @returns The controls.
 */
export function RowFilters({
  rows,
  status,
  search,
  onStatus,
  onSearch,
}: {
  rows: readonly ImportRow[];
  status: StatusFilter;
  search: string;
  onStatus: (s: StatusFilter) => void;
  onSearch: (q: string) => void;
}) {
  const options = STATUS_FILTERS.map((f) => ({ value: f.value, label: `${f.label} (${rows.filter((r) => hasStatus(r, f.value)).length})` }));
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="max-w-full overflow-x-auto">
        <Segmented label="Show rows" value={status} options={options} onChange={onStatus} />
      </div>
      <Input
        type="search"
        aria-label="Search rows"
        placeholder="Search rows"
        maxLength={200}
        className="w-full sm:w-64"
        value={search}
        onChange={(e) => onSearch(e.target.value)}
      />
    </div>
  );
}
