import { Button } from "@/components/ui/button";

/** How many rows are picked, and what can be done with them. The text is a polite live region. */
export function SelectionBar({
  count,
  hidden,
  matching,
  allMatchingSelected,
  announcement,
  onSelectMatching,
  onEdit,
  onClear,
}: {
  count: number;
  /** Selected rows the filters don't show. */
  hidden: number;
  /** Rows the filters show. */
  matching: number;
  allMatchingSelected: boolean;
  /** What the last bulk change did. */
  announcement: string;
  onSelectMatching: () => void;
  onEdit: () => void;
  onClear: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted px-4 py-2">
      <div role="status" className="mr-auto text-sm">
        <p className="m-0 font-semibold">
          {count === 0 ? "No rows selected" : `${count} row${count === 1 ? "" : "s"} selected${hidden > 0 ? ` (${hidden} not shown)` : ""}`}
        </p>
        {announcement && <p className="m-0 text-[13px] text-muted-foreground">{announcement}</p>}
      </div>
      <Button variant="outline" disabled={matching === 0 || allMatchingSelected} onClick={onSelectMatching}>
        {`Select all ${matching} matching`}
      </Button>
      <Button disabled={count === 0} onClick={onEdit}>
        Edit selected
      </Button>
      <Button variant="ghost" disabled={count === 0} onClick={onClear}>
        Clear selection
      </Button>
    </div>
  );
}
