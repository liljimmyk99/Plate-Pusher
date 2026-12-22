import { useState } from "react";
import { Link } from "react-router";
import { errorMessage, useImports, type ImportSummary } from "@/api";
import { LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { shortDate } from "@/lib/dates";
import { ImportStatusBadge } from "../import/ImportPage";
import { UndoImportDialog } from "../import/UndoImportDialog";

const RECENT = 5;

/**
 * Settings → Data → Import: the most recent imports with Undo import (the Import page's own
 * confirm, from the undo preview) and a link to Import. A table on desktop, a list on a phone.
 *
 * @returns The section.
 */
export function RecentImportsSection() {
  const imports = useImports();
  const mobile = useIsMobile();
  const [confirm, setConfirm] = useState<ImportSummary | null>(null);
  const list = imports.data?.slice(0, RECENT) ?? [];
  /**
   * An import's Undo button, which asks first.
   *
   * @param i - The import.
   * @returns The button, or false when there is nothing to undo.
   */
  const undo = (i: ImportSummary) =>
    i.status === "imported" && (
      <Button size={mobile ? "default" : "sm"} variant="ghost" className={mobile ? "h-12" : undefined} aria-label={`Undo import ${i.file_name}`} onClick={() => setConfirm(i)}>
        {mobile ? "Undo" : "Undo import"}
      </Button>
    );

  return (
    <SectionCard
      title="Import"
      description="Bring in past workouts from a Markdown table, a spreadsheet or pasted text. Review happens on the Import page."
      action={
        <Button asChild variant="outline">
          <Link to="/import">Open Import</Link>
        </Button>
      }
    >
      {imports.isPending ? (
        <LoadingSection label="recent imports" rows={2} />
      ) : imports.isError ? (
        <LoadError message={errorMessage(imports.error)} onRetry={() => void imports.refetch()} />
      ) : list.length === 0 ? (
        <p className="m-0 text-muted-foreground">No imports yet. Open Import to bring in your first file.</p>
      ) : mobile ? (
        <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">
          {list.map((i) => (
            <li key={i.id} aria-label={i.file_name} className="flex min-h-16 items-center gap-2 py-2">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-semibold">{i.file_name}</span>
                <span className="text-meta text-muted-foreground tabular-nums">{`${shortDate(i.created_at)}${i.format === "share" ? "" : ` · ${workouts(i.workouts)}`}`}</span>
              </span>
              <ImportStatusBadge status={i.status} />
              {undo(i)}
            </li>
          ))}
        </ul>
      ) : (
        <Table className="min-w-[520px]">
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>File</TableHead>
              <TableHead>Workouts</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((i) => (
              <TableRow key={i.id} aria-label={i.file_name}>
                <TableCell className="tabular-nums">{shortDate(i.created_at)}</TableCell>
                <TableCell className="font-semibold">{i.file_name}</TableCell>
                <TableCell className="tabular-nums">{i.format === "share" ? "–" : i.workouts}</TableCell>
                <TableCell>
                  <ImportStatusBadge status={i.status} />
                </TableCell>
                <TableCell className="text-right">{undo(i)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {confirm && <UndoImportDialog importId={confirm.id} fileName={confirm.file_name} open onClose={() => setConfirm(null)} />}
    </SectionCard>
  );
}

/**
 * A count of workouts in words.
 *
 * @param n - The count.
 * @returns The text, e.g. "2 workouts".
 */
const workouts = (n: number) => `${n} ${n === 1 ? "workout" : "workouts"}`;
