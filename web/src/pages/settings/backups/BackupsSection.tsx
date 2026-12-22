import { useEffect, useState } from "react";
import { Check, Copy, TriangleAlert } from "lucide-react";
import { errorMessage, useAdminBackups, useBackupEvents, useStartBackup, type BackupList, type BackupRun } from "@/api";
import { ErrorAlert, LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { StatusLine } from "@/components/StatusLine";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBytes, formatUptime } from "@/lib/status";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

const GUIDE_URL = "https://github.com/liljimmyk99/Plate-Pusher/blob/master/docs/backups.md";
const DAY_MS = 24 * 60 * 60 * 1000;

type BackupHealth = "on" | "behind" | "off";

/**
 * Off without a folder; Behind when the newest snapshot is over a day old.
 *
 * @param list - The backups.
 * @param now - The time now, in milliseconds.
 * @returns The health.
 */
function backupHealth(list: BackupList, now = Date.now()): BackupHealth {
  if (!list.enabled) return "off";
  const newest = list.snapshots[0];
  return newest && now - Date.parse(newest.started_at) > DAY_MS ? "behind" : "on";
}

const PILL: Record<BackupHealth, { label: string; className: string }> = {
  on: { label: "Nightly on", className: "border-success-alert-border text-success-alert-foreground" },
  behind: { label: "Behind", className: "border-drop-border text-drop-foreground" },
  off: { label: "Off", className: "border-danger-alert-border text-danger-alert-foreground" },
};

/**
 * A backup status as a coloured pill.
 *
 * @param props - The health.
 * @returns The pill.
 */
function HealthPill({ health }: { health: BackupHealth }) {
  return (
    <Badge variant="outline" className={PILL[health].className}>
      {PILL[health].label}
    </Badge>
  );
}

/**
 * The status pill for the Settings menu (shares the section's query).
 *
 * @returns The pill, or nothing until it has loaded.
 */
export function BackupHealthBadge() {
  const data = useAdminBackups().data;
  return data ? <HealthPill health={backupHealth(data)} /> : null;
}

/**
 * The status for the phone's Backups row.
 *
 * @returns The text, or nothing until it has loaded.
 */
export function BackupHealthValue() {
  const data = useAdminBackups().data;
  return data ? PILL[backupHealth(data)].label : null;
}

/**
 * "Today 19:15" or "Dec 11 03:00", in local time.
 *
 * @param ts - The time.
 * @returns The text.
 */
function when(ts: string): string {
  const d = new Date(ts);
  const time = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  const day = d.toDateString() === new Date().toDateString() ? "Today" : new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(d);
  return `${day} ${time}`;
}

/**
 * How many whole days ago something was.
 *
 * @param ts - The time.
 * @returns The number of days.
 */
const daysOld = (ts: string) => Math.floor((Date.now() - Date.parse(ts)) / DAY_MS);
/**
 * A backup's kind in words.
 *
 * @param run - The backup.
 * @returns "Manual" or "Nightly".
 */
const kindLabel = (run: BackupRun) => (run.kind === "manual" ? "Manual" : "Nightly");
/**
 * A backup's size in words.
 *
 * @param run - The backup.
 * @returns The size, or a dash while it isn't known.
 */
const size = (run: BackupRun) => (run.size_bytes === null ? "—" : formatBytes(run.size_bytes));

/**
 * "0:07", "12:30": time since `from`.
 *
 * @param from - The start.
 * @param now - The time now, in milliseconds.
 * @returns The time, in minutes and seconds.
 */
function elapsed(from: string, now: number): string {
  const s = Math.max(0, Math.floor((now - Date.parse(from)) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Copies text to the clipboard and says so, or says to copy it by hand.
 *
 * @param text - The text.
 * @param what - What it is, for the message, e.g. "Path".
 */
function copy(text: string, what: string) {
  navigator.clipboard.writeText(text).then(
    () => toast(`${what} copied`),
    () => toast.error("Couldn't copy. Select the text and copy it yourself."),
  );
}

/**
 * A command or path in a code box with a copy button beside it.
 *
 * @param props - The text to copy, a `label` above it, the button's text, and `what` it is for
 *   the message.
 * @returns The box.
 */
function CopyLine({ label, text, button, what }: { label?: string; text: string; button: string; what: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      {label && <span className="text-xs font-semibold text-muted-foreground">{label}</span>}
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-[1_1_280px] rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-meta break-all">{text}</code>
        <Button variant="outline" size="sm" onClick={() => copy(text, what)}>
          <Copy aria-hidden="true" />
          {button}
        </Button>
      </div>
    </div>
  );
}

/**
 * One fact about the backups.
 *
 * @param props - The label, the value, the line below, and whether to use the code font.
 * @returns The tile.
 */
function Tile({ label, value, sub, mono = false }: { label: string; value: string; sub: string; mono?: boolean }) {
  return (
    <div className="rounded-xl border border-border bg-muted px-4 py-3.5">
      <div className="text-xs font-semibold text-muted-foreground">{label}</div>
      <div className={cn("mt-1 break-all", mono ? "font-mono text-meta" : "font-heading text-xl font-semibold tabular-nums")}>{value}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>
    </div>
  );
}

const STEPS = [
  { phase: "snapshot", dot: "Snapshot", label: "Taking the snapshot…" },
  { phase: "save", dot: "Save to folder", label: "Saving to the folder…" },
  { phase: "prune", dot: "Clean up old ones", label: "Removing snapshots past the 14 newest…" },
] as const;

/**
 * Ticks every second while mounted, for the elapsed timer.
 *
 * @returns The time now, in milliseconds.
 */
function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/**
 * A backup in progress: its step, bytes done and elapsed time.
 *
 * @param props - The backup.
 * @returns The panel.
 */
function RunningPanel({ run }: { run: BackupRun }) {
  const now = useNow();
  const step = Math.max(0, STEPS.findIndex((s) => s.phase === run.phase));
  const total = run.bytes_total;
  // The bar measures the snapshot step; after it the bytes are all written.
  const value = step > 0 ? 100 : total ? Math.min(100, Math.round((run.bytes_done / total) * 100)) : null;
  const detail =
    step > 0 ? STEPS[step].dot : total ? `${formatBytes(run.bytes_done)} of ${formatBytes(total)}` : `${formatBytes(run.bytes_done)} written`;
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3 rounded-xl border border-input bg-background px-4.5 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <span className="font-semibold">{STEPS[step].label}</span>
        <span className="text-meta text-muted-foreground tabular-nums">{`${detail} · ${elapsed(run.started_at, now)}`}</span>
      </div>
      <Progress
        value={value}
        aria-label="Backup progress"
        getValueLabel={() => detail}
        className={cn("h-2.5", value === null && "motion-safe:animate-pulse")}
      />
      <ol className="m-0 flex list-none flex-wrap gap-4.5 p-0 text-meta">
        {STEPS.map((s, i) => (
          <li
            key={s.phase}
            aria-current={i === step ? "step" : undefined}
            className={cn("flex items-center gap-1.5", i <= step ? "text-foreground" : "text-muted-foreground", i === step && "font-semibold")}
          >
            <span aria-hidden="true" className={cn("size-2 rounded-full", i < step ? "bg-success" : i === step ? "bg-primary" : "bg-input")} />
            {s.dot}
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * A finished backup: its size, where it is, and the command to copy it.
 *
 * @param props - The backup.
 * @returns The panel.
 */
function DonePanel({ run }: { run: BackupRun }) {
  const took = run.duration_ms === null ? "" : ` in ${formatUptime(Math.round(run.duration_ms / 1000))}`;
  return (
    <div role="status" className="flex flex-col gap-3.5 rounded-xl border border-success-alert-border bg-success-alert px-4.5 py-4">
      <div className="flex items-center gap-2.5 font-semibold">
        <Check aria-hidden="true" className="size-5 text-success-alert-foreground" />
        {`Backup saved · ${size(run)}${took}`}
      </div>
      <CopyLine label="Saved on the Mac mini to" text={run.host_path ?? run.location} button="Copy path" what="Path" />
      {run.copy_command && (
        <CopyLine label="Copy it to your computer · run this on your Mac" text={run.copy_command} button="Copy command" what="Command" />
      )}
    </div>
  );
}

/**
 * A backup that failed, or that the server stopped reporting on.
 *
 * @param props - The backup, if anything is known of it.
 * @returns The alert.
 */
function FailedPanel({ run }: { run?: BackupRun }) {
  return (
    <ErrorAlert>
      <p className="m-0 font-semibold">The backup didn’t finish</p>
      <p className="m-0">{`${run?.error_message ?? "The server stopped reporting on it."} Older snapshots are untouched.`}</p>
    </ErrorAlert>
  );
}

/**
 * Settings → Backups (admins only; root §6 use case 15).
 *
 * @returns The section's cards.
 */
export function BackupsSection() {
  const list = useAdminBackups();
  const start = useStartBackup();
  const [followed, setFollowed] = useState<string>();
  const running = list.data?.running ?? null;
  // A run going on load (a reload, the nightly one, or one that beat our click) is followed too.
  if (running && running.id !== followed) setFollowed(running.id);
  const { run, lost } = useBackupEvents(followed);

  if (list.isPending) return <LoadingSection label="backups" rows={4} />;
  if (list.isError) return <LoadError message={errorMessage(list.error)} onRetry={() => void list.refetch()} />;
  const data = list.data;
  const health = backupHealth(data);
  const newest = data.snapshots[0];
  const busy = start.isPending || (!lost && run?.status === "running") || running !== null;
  const ageDays = newest ? daysOld(newest.started_at) : 0;

  return (
    <>
      <SectionCard
        title="Backups"
        description="A snapshot of the whole database, for every account on this server. One runs every night at 03:00 UTC; take one yourself before an upgrade or a big import. The 14 newest are kept."
        action={
          <div className="flex flex-wrap items-center justify-end gap-3">
            <HealthPill health={health} />
            {health !== "off" && (
              <Button
                disabled={busy}
                onClick={() => start.mutate(undefined, { onSuccess: (r) => setFollowed(r.id) })}
              >
                {busy ? "Backing up…" : "Back up now"}
              </Button>
            )}
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          {health === "off" && (
            <Alert variant="destructive" role="status">
              <TriangleAlert aria-hidden="true" />
              <AlertDescription>
                <p>
                  This server has no backup folder, so nothing is backed up and Back up now is unavailable. Set <code>BACKUP_DIR</code> (and{" "}
                  <code>BACKUP_HOST_DIR</code> for its path on the Mac mini), then restart the API.
                </p>
              </AlertDescription>
            </Alert>
          )}
          {health === "behind" && (
            <Alert className="border-drop-border bg-drop text-drop-foreground">
              <TriangleAlert aria-hidden="true" />
              <AlertDescription>
                <p>{`The newest snapshot is ${ageDays} ${ageDays === 1 ? "day" : "days"} old. Check that the API is running and the folder is writable, then back up now.`}</p>
              </AlertDescription>
            </Alert>
          )}
          {start.isError && <ErrorAlert>{errorMessage(start.error)}</ErrorAlert>}

          {lost || run?.status === "failed" ? (
            <FailedPanel run={run} />
          ) : run?.status === "running" ? (
            <RunningPanel run={run} />
          ) : run?.status === "succeeded" ? (
            <DonePanel run={run} />
          ) : null}

          <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
            <Tile
              label="Last backup"
              value={newest ? when(newest.started_at) : "None yet"}
              sub={newest ? `${kindLabel(newest)} · ${size(newest)}` : "No snapshots"}
            />
            <Tile label="Next nightly" value={data.next_nightly_at ? when(data.next_nightly_at) : "Not scheduled"} sub="03:00 UTC" />
            <Tile
              label="Folder on the Mac mini"
              mono
              value={data.host_folder ?? data.folder ?? "Not set"}
              sub={
                !data.enabled
                  ? "BACKUP_DIR is empty"
                  : data.host_folder
                    ? "Copy snapshots off with scp"
                    : "Path inside the API container; set BACKUP_HOST_DIR for the Mac mini's"
              }
            />
          </div>
        </div>
      </SectionCard>

      {data.enabled && (
        <SectionCard flush title="Snapshots" description="Newest first. Copy one off the Mac mini with its scp line.">
          {data.snapshots.length === 0 ? (
            <StatusLine inset>No snapshots yet. Back up now to take the first.</StatusLine>
          ) : (
            <Table className="min-w-[560px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Taken</TableHead>
                  <TableHead>Kind</TableHead>
                  <TableHead>Size</TableHead>
                  <TableHead className="pr-5">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.snapshots.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="pl-5">
                      <span className="flex flex-col">
                        <span className="font-semibold tabular-nums">{when(s.started_at)}</span>
                        <span className="font-mono text-xs text-muted-foreground">{s.file_name}</span>
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge variant={s.kind === "manual" ? "info" : "archived"}>{kindLabel(s)}</Badge>
                    </TableCell>
                    <TableCell className="tabular-nums">{size(s)}</TableCell>
                    <TableCell className="pr-5 text-right">
                      {s.copy_command && (
                        <Button variant="ghost" size="sm" aria-label={`Copy scp command for ${s.file_name}`} onClick={() => copy(s.copy_command!, "Command")}>
                          Copy scp
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </SectionCard>
      )}

      <SectionCard
        title="Restore"
        description="Replaces every account’s data with a snapshot’s, so it is done on the Mac mini, not here. Anything logged after the snapshot is lost: back up first."
      >
        <div className="flex flex-col gap-3">
          <CopyLine text={`scripts/restore.sh ${newest?.file_name ?? "<snapshot file>"}`} button="Copy command" what="Command" />
          <a href={GUIDE_URL} target="_blank" rel="noreferrer" className="self-start text-sm font-semibold text-link hover:text-link-hover">
            Read the backup and restore guide
          </a>
        </div>
      </SectionCard>
    </>
  );
}
