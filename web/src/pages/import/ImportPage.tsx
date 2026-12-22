import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { ClipboardPaste, Download, Upload } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { shortDate } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { detectShare, ShareError } from "@/lib/share";
import { Page } from "../Page";
import { ImportSteps } from "./ImportSteps";
import { UndoImportDialog } from "./UndoImportDialog";
import { StackedLabel } from "@/components/FormField";

const ACCEPT = ".md,.markdown,.xlsx,.csv,.json";

/**
 * Opens the share review when the text holds a share (a `pp-share:` line or share JSON). Returns
 * true when it did; a broken or newer share sets `onError` and also returns true.
 *
 * @param text - The pasted text or the file's text.
 * @param navigate - The router's navigate function.
 * @param onError - Shows the message.
 * @returns Whether the text was a share, readable or not.
 */
async function openShare(text: string, navigate: ReturnType<typeof useNavigate>, onError: (m: string) => void): Promise<boolean> {
  try {
    const share = await detectShare(text);
    if (!share) return false;
    navigate("/import/share", { state: { share } });
  } catch (e) {
    onError(e instanceof ShareError ? e.message : "This isn't a Plate Pusher share.");
  }
  return true;
}

/**
 * Import, step 1: upload a file (or download the template), paste text, and past imports with Undo.
 *
 * @returns The page.
 */
export function ImportPage() {
  const navigate = useNavigate();
  const upload = useUploadImport();
  const template = useDownloadTemplate();
  const fileInput = useRef<HTMLInputElement>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  /**
   * Opens a chosen or dropped file: a share goes to the share review, anything else is uploaded and
   * goes to the import review.
   *
   * @param file - The file, or undefined when none was chosen.
   */
  async function onFile(file: File | undefined) {
    if (!file) return;
    setShareError(null);
    if (file.name.toLowerCase().endsWith(".json") && (await openShare(await file.text(), navigate, setShareError))) return;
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
        <div
          data-testid="file-drop"
          className={cn("flex flex-col items-start gap-3 rounded-xl border border-dashed border-planned-border p-4", over && "border-primary bg-primary/5")}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            if (!upload.isPending) void onFile(e.dataTransfer.files[0]);
          }}
        >
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPT}
            className="sr-only"
            aria-label="Choose a file to import"
            tabIndex={-1}
            onChange={(e) => {
              void onFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <Button onClick={() => fileInput.current?.click()} disabled={upload.isPending}>
            <Upload aria-hidden="true" />
            {upload.isPending ? "Reading…" : "Choose a file"}
          </Button>
          <p className="m-0 text-meta text-muted-foreground">
            Or drop a file here. Nothing is saved to your log until you review it and press Import. Files are read once and never kept as files.
          </p>
          {shareError && <ErrorAlert>{shareError}</ErrorAlert>}
          {upload.isError && <ErrorAlert>{errorMessage(upload.error)}</ErrorAlert>}
          {template.isError && <ErrorAlert>{errorMessage(template.error)}</ErrorAlert>}
        </div>
      </SectionCard>
      <PasteText />
      <PastImports />
    </Page>
  );
}

const PASTE_PLACEHOLDER = "Push Day 3/12\nName\tAmount\tWeight\nBench Press\t3 x 10\t135\nCable Fly\t15x12x10\t30";

/**
 * Import from pasted text: a table copied from Notes (tab-separated) or a Markdown table.
 *
 * @returns The section.
 */
function PasteText() {
  const navigate = useNavigate();
  const upload = useUploadImport();
  const [text, setText] = useState("");
  const [shareError, setShareError] = useState<string | null>(null);
  const empty = text.trim() === "";

  return (
    <SectionCard
      title="Paste text"
      description="Paste a share from Plate Pusher (the whole message), or a table from Notes (Name, Amount and Weight columns, separated by tabs) or a Markdown table. A first line like “Push Day 3/12” names the routine and the date."
    >
      <form
        className="flex flex-col items-start gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (empty) return;
          setShareError(null);
          void openShare(text, navigate, setShareError).then((isShare) => {
            if (!isShare) upload.mutate({ text }, { onSuccess: (review) => navigate(`/import/${review.import.id}`) });
          });
        }}
      >
        <StackedLabel className="w-full">
          Workout text
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={10}
            spellCheck={false}
            placeholder={PASTE_PLACEHOLDER}
            className="font-mono text-meta [tab-size:16]"
          />
        </StackedLabel>
        <p className="m-0 text-meta text-muted-foreground">
          In pasted text, an amount like 15x12x10 is one drop set (15 → 12 → 10 reps), and “Bar + 5” is 5 lb. A name like “Fly Superset Push Up” is a superset. F, Failure, AMRAP or Max means to failure (3xF, or 3x8F if you reached 8).
        </p>
        <Button type="submit" disabled={empty || upload.isPending}>
          <ClipboardPaste aria-hidden="true" />
          {upload.isPending ? "Reading…" : "Review pasted text"}
        </Button>
        {shareError && <ErrorAlert>{shareError}</ErrorAlert>}
        {upload.isError && <ErrorAlert>{errorMessage(upload.error)}</ErrorAlert>}
      </form>
    </SectionCard>
  );
}

const STATUS_LABEL: Record<ImportSummary["status"], string> = { review: "In review", imported: "Imported", undone: "Undone" };

/**
 * An import's status as a badge (also on Settings → Data).
 *
 * @param props - The status.
 * @returns The badge.
 */
export function ImportStatusBadge({ status }: { status: ImportSummary["status"] }) {
  return <Badge variant={status === "imported" ? "info" : status === "undone" ? "archived" : "planned"}>{STATUS_LABEL[status]}</Badge>;
}

/**
 * What an import did, in one line.
 *
 * @param i - The import.
 * @returns The line, e.g. "3 workouts · 42 sets".
 */
function summaryLine(i: ImportSummary): string {
  if (i.status === "review") return "Waiting for review";
  if (i.status === "undone") return "Everything it added was removed";
  if (i.format === "share") return i.routines_created ? "1 routine" : `${i.exercises_created} new exercise${i.exercises_created === 1 ? "" : "s"}`;
  const parts = [`${i.workouts} workout${i.workouts === 1 ? "" : "s"}`, `${i.sets} sets`];
  if (i.routines_created) parts.push("1 routine saved");
  if (i.exercises_created) parts.push(`${i.exercises_created} new exercise${i.exercises_created === 1 ? "" : "s"}`);
  if (i.problem_rows) parts.push(`${i.problem_rows} skipped`);
  return parts.join(" · ");
}

/**
 * Every import so far, with what can be done to each: review, undo or remove.
 *
 * @returns The section.
 */
function PastImports() {
  const imports = useImports();
  const remove = useDeleteImport();
  const [confirm, setConfirm] = useState<ImportSummary | null>(null);

  return (
    <SectionCard title="Past imports" description="Undo removes the workouts an import added, and the exercises it created that nothing else uses">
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
                  <ImportStatusBadge status={i.status} />
                </span>
                <span className="text-meta text-muted-foreground">{`${shortDate(i.created_at)} · ${summaryLine(i)}`}</span>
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
