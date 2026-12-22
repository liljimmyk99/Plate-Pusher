import { History, Redo2, Undo2 } from "lucide-react";
import { useState } from "react";
import { errorMessage, useImportEdits, type ImportEditAction, type ImportReview } from "@/api";
import { LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

const ACTION: Record<ImportEditAction, string> = { edit: "Edit", skip: "Skip", restore: "Restore", revert: "Revert to file" };

/**
 * Undo and Redo, and a side sheet listing the steps. Redo is enabled only right after an undo.
 *
 * @param props - The import, whether undo and redo are possible, and their callbacks.
 * @returns The buttons and the sheet.
 */
export function HistoryControls({
  importId,
  history,
  busy,
  onUndo,
  onRedo,
}: {
  importId: string;
  history: ImportReview["history"];
  busy: boolean;
  onUndo: () => void;
  onRedo: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={busy || !history.can_undo} onClick={onUndo}>
          <Undo2 aria-hidden="true" />
          Undo
        </Button>
        <Button variant="outline" disabled={busy || !history.can_redo} onClick={onRedo}>
          <Redo2 aria-hidden="true" />
          Redo
        </Button>
        <Button variant="ghost" onClick={() => setOpen(true)}>
          <History aria-hidden="true" />
          History
        </Button>
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>Edit history</SheetTitle>
            <SheetDescription>Steps taken in this review, newest first</SheetDescription>
          </SheetHeader>
          <Steps importId={importId} open={open} />
        </SheetContent>
      </Sheet>
    </>
  );
}

/**
 * The history sheet's list, fetched while the sheet is open.
 *
 * @param props - The import, and whether the sheet is open.
 * @returns The list.
 */
function Steps({ importId, open }: { importId: string; open: boolean }) {
  const edits = useImportEdits(importId, open);
  if (edits.isPending) return <LoadingSection label="history" />;
  if (edits.isError) return <LoadError message={errorMessage(edits.error)} onRetry={() => void edits.refetch()} />;
  const { items, trimmed } = edits.data;
  const latest = items.find((s) => !s.undone)?.id;
  return (
    <div className="flex flex-col gap-3 overflow-auto px-4 pb-4">
      {items.length === 0 && <p className="m-0 text-sm text-muted-foreground">No edits yet</p>}
      <ol aria-label="Steps" className="m-0 flex list-none flex-col gap-2 p-0">
        {items.map((s) => (
          <li key={s.id} className="flex flex-col gap-0.5 rounded-md border p-3 text-sm">
            <span className="flex flex-wrap items-center gap-2 font-semibold">
              {ACTION[s.action]}
              {s.id === latest && <Badge variant="selected">Latest</Badge>}
              {s.undone && <Badge variant="archived">Undone</Badge>}
            </span>
            <span className="text-muted-foreground">
              {`${s.rows_changed} ${s.rows_changed === 1 ? "row" : "rows"} changed`}
              {s.fields.length > 0 && ` · ${s.fields.join(", ")}`}
            </span>
            <time className="text-xs text-muted-foreground" dateTime={s.created_at}>
              {new Date(s.created_at).toLocaleTimeString()}
            </time>
          </li>
        ))}
      </ol>
      {trimmed && <p className="m-0 text-xs text-muted-foreground">Older steps were dropped to keep the history short</p>}
    </div>
  );
}
