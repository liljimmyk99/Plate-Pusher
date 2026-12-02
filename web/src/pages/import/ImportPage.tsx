import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Download, Upload } from "lucide-react";
import {
  errorMessage,
  useDeleteImport,
  useDownloadTemplate,
  useImports,
    useUploadImport,
  type ImportSummary,
} from "@/api";
import { ErrorAlert, LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { shortDate } from "@/lib/dates";
import { Page } from "../Page";
import { ImportSteps } from "./ImportSteps";
import { UndoImportDialog } from "./UndoImportDialog";

const ACCEPT = ".md,.markdown,.xlsx,.csv";

/** Import, step 1: upload a file (or download the template), and past imports with Undo. */
export function ImportPage() {
  const navigate = useNavigate();
  const upload = useUploadImport();
  const template = useDownloadTemplate();
  const fileInput = useRef<HTMLInputElement>(null);

  function onFile(file: File | undefined) {
    if (!file) return;
    upload.mutate(file, { onSuccess: (review) => navigate(`/import/${review.import.id}`) });
  }

  return (
    <Page title="Import" eyebrow="Bring in past workouts">
      <ImportSteps step="upload" />
      <SectionCard
        title="Upload a file"
        description="A Markdown table (.md), a spreadsheet (.xlsx) or a .csv with Name, Amount and Weight columns, and optionally Date, Routine and Notes."
        action={
          <Button variant="outline" onClick={() => template.mutate()} disabled={template.isPending}>
            <Download aria-hidden="true" />
            Download template
          </Button>
        }
      >
        <div className="flex flex-col items-start gap-3">
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPT}
            className="sr-only"
            aria-label="Choose a file to import"
            tabIndex={-1}
            onChange={(e) => {
              onFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <Button onClick={() => fileInput.current?.click()} disabled={upload.isPending}>
            <Upload aria-hidden="true" />
            {upload.isPending ? "Reading…" : "Choose a file"}
          </Button>
          <p className="m-0 text-[13px] text-muted-foreground">
            Nothing is saved to your log until you review it and press Import. Files are read once and never kept as files.
          </p>
          {upload.isError && <ErrorAlert>{errorMessage(upload.error)}</ErrorAlert>}
          {template.isError && <ErrorAlert>{errorMessage(template.error)}</ErrorAlert>}
        </div>
      </SectionCard>
      <PastImports />
    </Page>
  );
}

const STATUS_LABEL: Record<ImportSummary["status"], string> = { review: "In review", imported: "Imported", undone: "Undone" };

function summaryLine(i: ImportSummary): string {
  if (i.status === "review") return "Waiting for review";
  if (i.status === "undone") return "Everything it added was removed";
  const parts = [`${i.workouts} workout${i.workouts === 1 ? "" : "s"}`, `${i.sets} sets`];
  if (i.routines_created) parts.push("1 routine saved");
  if (i.exercises_created) parts.push(`${i.exercises_created} new exercise${i.exercises_created === 1 ? "" : "s"}`);
  if (i.problem_rows) parts.push(`${i.problem_rows} skipped`);
  return parts.join(" · ");
}

function PastImports() {
  const imports = useImports();
  const remove = useDeleteImport();
  const [confirm, setConfirm] = useState<ImportSummary | null>(null);

  return (
    <SectionCard title="Past imports" description="Undo removes the workouts an import added, and the exercises it created that nothing else uses.">
      {imports.isPending ? (
        <LoadingSection label="imports" rows={2} />
      ) : imports.isError ? (
        <LoadError message={errorMessage(imports.error)} onRetry={() => void imports.refetch()} />
      ) : imports.data.length === 0 ? (
        <p className="m-0 text-muted-foreground">No imports yet. Choose a file above to bring in your first one.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {imports.data.map((i) => (
            <li key={i.id} aria-label={i.file_name} className="flex flex-wrap items-center gap-3 rounded-lg border bg-background px-3 py-2">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  <span className="truncate">{i.file_name}</span>
                  <Badge variant={i.status === "imported" ? "info" : i.status === "undone" ? "archived" : "planned"}>{STATUS_LABEL[i.status]}</Badge>
                </span>
                <span className="text-[13px] text-muted-foreground">{`${shortDate(i.created_at)} · ${summaryLine(i)}`}</span>
              </span>
              {i.status === "review" && (
                <Button asChild size="sm" variant="outline">
                  <Link to={`/import/${i.id}`} aria-label={`Review ${i.file_name}`}>
                    Review
                  </Link>
                </Button>
              )}
              {i.status === "imported" && (
                <Button size="sm" variant="outline" aria-label={`Undo import ${i.file_name}`} onClick={() => setConfirm(i)}>
                  Undo import
                </Button>
              )}
              {i.status !== "imported" && (
                <Button size="sm" variant="ghost" aria-label={`Remove ${i.file_name}`} onClick={() => remove.mutate(i.id)}>
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {remove.isError && <ErrorAlert>{errorMessage(remove.error)}</ErrorAlert>}
      {confirm && <UndoImportDialog importId={confirm.id} fileName={confirm.file_name} open onClose={() => setConfirm(null)} />}
    </SectionCard>
  );
}
