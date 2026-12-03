import { useState } from "react";
import { Download } from "lucide-react";
import { errorMessage, useExportBackupJson, useExportStatus, useExportWorkoutsCsv } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
import { SectionCard } from "@/components/SectionCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** "Last exported Nov 28", or "Never exported". */
function lastLine(at: string | null | undefined): string {
  if (!at) return "Never exported";
  const d = new Date(at);
  return Number.isNaN(d.getTime())
    ? "Never exported"
    : `Last exported ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d)}`;
}

/** Export data (use case 17): the workout log as CSV for a date range. */
export function ExportSection() {
  const status = useExportStatus();
  const csv = useExportWorkoutsCsv();
  const backup = useExportBackupJson();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const badRange = from !== "" && to !== "" && from > to;

  return (
    <SectionCard title="Export data" description="Your data, as files you keep. Exporting never changes anything in the app.">
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-3">
          <div>
            <h3 className="m-0 text-base font-semibold">Workout log · CSV</h3>
            <p className="m-0 text-[13px] text-muted-foreground">
              One row per exercise you did, in the same columns the importer reads (Date · Routine · Name · Amount · Weight · Notes), so it opens in a
              spreadsheet and imports back in.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1.5 text-sm font-semibold">
              From
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-44" aria-invalid={badRange ? true : undefined} />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-semibold">
              To
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-44" aria-invalid={badRange ? true : undefined} />
            </label>
            <Button onClick={() => csv.mutate({ from, to })} disabled={csv.isPending || badRange}>
              <Download aria-hidden="true" />
              Download CSV
            </Button>
          </div>
          <p className="m-0 text-[13px] text-muted-foreground">
            {badRange ? "The start date is after the end date." : "Leave both dates empty to export everything."}
          </p>
          <p className="m-0 text-[13px] text-muted-foreground" data-testid="last-csv">
            {lastLine(status.data?.workouts_csv)}
          </p>
          {csv.isError && <ErrorAlert>{errorMessage(csv.error)}</ErrorAlert>}
        </div>

        <div className="flex flex-col gap-3 border-t pt-5">
          <div>
            <h3 className="m-0 text-base font-semibold">Full backup · JSON</h3>
            <p className="m-0 text-[13px] text-muted-foreground">
              Everything in one file: muscle groups, exercises with their variations, variants, targets and aliases, supersets, routines and every workout.
              Weights are exact (hundredths of a pound).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" onClick={() => backup.mutate()} disabled={backup.isPending}>
              <Download aria-hidden="true" />
              Download backup
            </Button>
            <span className="text-[13px] text-muted-foreground" data-testid="last-backup">
              {lastLine(status.data?.backup_json)}
            </span>
          </div>
          {backup.isError && <ErrorAlert>{errorMessage(backup.error)}</ErrorAlert>}
        </div>
      </div>
    </SectionCard>
  );
}
