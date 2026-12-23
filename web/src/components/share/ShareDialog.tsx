import { useEffect, useState } from "react";
import { Copy, Download, Share2 } from "lucide-react";
import { errorMessage, saveBlob, useShareFile, type ShareKind } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { Segmented } from "@/components/Segmented";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { shareFileName, shareLines, shareSummary, shareText, type ShareFile } from "@/lib/share";
import { toast } from "@/lib/toast";

export const COPIED = "Copied. Send it in Messages or Notes; they paste it on their Import tab.";

/**
 * Share a routine, an exercise or a finished workout (use case 21). The share is a read-only GET;
 * Text (default) copies a readable message ending in one `pp-share:` line, File downloads the JSON.
 * Phones can use the share sheet.
 *
 * @param props - What to share, and whether it is open.
 * @returns The dialog.
 */
export function ShareDialog({ kind, id, open, onOpenChange }: { kind: ShareKind; id: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [weights, setWeights] = useState(true);
  const [mode, setMode] = useState<"text" | "file">("text");
  const share = useShareFile(kind, id, weights, open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{`Share this ${kind}`}</DialogTitle>
          <DialogDescription>They get a copy to import on their Import tab. Nothing stays linked.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center justify-between gap-3">
          <label htmlFor="share-weights" className="font-medium">
            Leave out weights
          </label>
          <Switch id="share-weights" checked={!weights} onCheckedChange={(v) => setWeights(!v)} />
        </div>
        <Segmented
          label="Share as"
          value={mode}
          options={[
            { value: "text", label: "Text" },
            { value: "file", label: "File" },
          ]}
          onChange={setMode}
        />
        {share.isError ? (
          <ErrorAlert>{errorMessage(share.error)}</ErrorAlert>
        ) : !share.data ? (
          <LoadingSection label="share" rows={2} />
        ) : (
          <ShareBody share={share.data} mode={mode} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The dialog's preview and buttons, once the share is built.
 *
 * @param props - The share, whether it goes as text or a file, and `onDone` to close the dialog.
 * @returns The dialog's body.
 */
function ShareBody({ share, mode, onDone }: { share: ShareFile; mode: "text" | "file"; onDone: () => void }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void shareText(share).then((t) => live && setText(t));
    return () => {
      live = false;
    };
  }, [share]);
  /**
   * The share as a JSON file.
   *
   * @returns The file.
   */
  const file = () => new File([JSON.stringify(share, null, 2)], shareFileName(share), { type: "application/json" });
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  /** Copies the message, and says so in a toast. */
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text ?? "");
      toast(COPIED);
    } catch {
      toast.error("Couldn't copy. Select the text and copy it by hand.");
    }
  };
  /**
   * Opens the system share sheet with the file, or with the message where files can't be shared.
   * Closing the sheet isn't an error.
   */
  const system = async () => {
    try {
      const f = file();
      if (mode === "file" && navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f] });
      else await navigator.share({ text: text ?? "" });
    } catch {
      /* cancelled */
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 font-semibold">{shareSummary(share)}</p>
      {mode === "text" ? (
        // Focusable so the keyboard can scroll it.
        <pre tabIndex={0} aria-label="Text to copy" className="m-0 max-h-56 overflow-auto rounded-lg border bg-muted p-3 font-mono text-meta whitespace-pre-wrap break-all">
          {shareLines(share).join("\n")}
          {"\n\nTo import, paste this whole message on the Import tab in Plate Pusher.\n"}
          {text ? text.slice(text.lastIndexOf("\n") + 1) : "…"}
        </pre>
      ) : (
        <p className="m-0 text-muted-foreground">{`Downloads ${shareFileName(share)}. Use it for very large shares or chat apps that cut long lines.`}</p>
      )}
      <DialogFooter>
        {canShare && (
          <Button variant="outline" onClick={() => void system()} disabled={!text}>
            <Share2 aria-hidden /> Share…
          </Button>
        )}
        {mode === "text" ? (
          <Button onClick={() => void copy()} disabled={!text}>
            <Copy aria-hidden /> Copy text
          </Button>
        ) : (
          <Button
            onClick={() => {
              saveBlob(file(), shareFileName(share));
              onDone();
            }}
          >
            <Download aria-hidden /> Download file
          </Button>
        )}
      </DialogFooter>
    </div>
  );
}
