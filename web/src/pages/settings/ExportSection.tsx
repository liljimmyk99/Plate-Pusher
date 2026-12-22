import { useState } from "react";
import { Download } from "lucide-react";
import { errorMessage, useExportBackupJson, useExportLibraryShare, useExportStatus, useExportWorkoutsCsv } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
import { SectionCard } from "@/components/SectionCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StackedLabel } from "@/components/FormField";

/**
 * "Last exported Nov 28, 7:15 PM", or "Never exported".
 *
 * @param at - When it was, if ever.
 * @returns The text.
 */
function lastLine(at: string | null | undefined): string {
  if (!at) return "Never exported";
  const d = new Date(at);
  return Number.isNaN(d.getTime())
    ? "Never exported"
    : `Last exported ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d)}`;
}

const box = "flex flex-col gap-3 rounded-xl border bg-muted p-4";

/**
 * Export data (use case 17): the workout log as CSV for a date range, every exercise as a share
 * file, and the full JSON backup.
 *
 * @returns The section.
 */
export function ExportSection() {
  const status = useExportStatus();
  const csv = useExportWorkoutsCsv();
  const backup = useExportBackupJson();
  const library = useExportLibraryShare();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const badRange = from !== "" && to !== "" && from > to;

  return (
    <SectionCard title="Export" description="Your data as files you keep. Exporting never changes anything.">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-4">
        <div className={`${box} col-span-full`}>
          <div>
            <h3 className="m-0 text-base font-semibold">Workout log · CSV</h3>
            <p className="m-0 text-meta text-muted-foreground">One row per entry, in the import columns. Opens in a spreadsheet and imports back in.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <StackedLabel className="flex-1">
              From
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-invalid={badRange ? true : undefined} />
            </StackedLabel>
            <StackedLabel className="flex-1">
              To
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-invalid={badRange ? true : undefined} />
            </StackedLabel>
          </div>
          <p className="m-0 text-meta text-muted-foreground">
            {badRange ? "The start date is after the end date." : "Leave both empty to export everything."}
          </p>
          <div className="mt-auto flex flex-wrap items-center gap-3">
            <Button onClick={() => csv.mutate({ from, to })} disabled={csv.isPending || badRange}>
              <Download aria-hidden="true" />
              Download CSV
            </Button>
            <span className="text-meta text-muted-foreground" data-testid="last-csv">
              {lastLine(status.data?.workouts_csv)}
            </span>
          </div>
          {csv.isError && <ErrorAlert>{errorMessage(csv.error)}</ErrorAlert>}
        </div>

        <div className={box}>
          <div>
            <h3 className="m-0 text-base font-semibold">Exercises · Share file</h3>
            <p className="m-0 text-meta text-muted-foreground">
              Every exercise with its variations, how-to notes and target weights. Import it on the Import tab, in this account or another, and pick which variations to bring in.
            </p>
          </div>
          <div className="mt-auto flex flex-wrap items-center gap-3">
            <Button variant="outline" onClick={() => library.mutate()} disabled={library.isPending}>
              <Download aria-hidden="true" />
              Download file
            </Button>
          </div>
          {library.isError && <ErrorAlert>{errorMessage(library.error)}</ErrorAlert>}
        </div>

        <div className={box}>
          <div>
            <h3 className="m-0 text-base font-semibold">Full backup · JSON</h3>
            <p className="m-0 text-meta text-muted-foreground">
              Muscle groups, exercises, variations, variants, targets, supersets, routines and every workout. The lossless copy.
            </p>
          </div>
          <div className="mt-auto flex flex-wrap items-center gap-3">
            <Button variant="outline" onClick={() => backup.mutate()} disabled={backup.isPending}>
              <Download aria-hidden="true" />
              Download JSON
            </Button>
            <span className="text-meta text-muted-foreground" data-testid="last-backup">
              {lastLine(status.data?.backup_json)}
            </span>
          </div>
          {backup.isError && <ErrorAlert>{errorMessage(backup.error)}</ErrorAlert>}
        </div>
      </div>
    </SectionCard>
  );
}
