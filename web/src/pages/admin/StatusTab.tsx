import { RefreshCw } from "lucide-react";
import { errorMessage, useAdminStatus } from "@/api";
import { LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { Button } from "@/components/ui/button";
import { shortDate } from "@/lib/dates";
import { formatBytes, formatUptime } from "@/lib/status";

/**
 * Admin → Status: the running server's version, uptime, database size and last backup.
 *
 * @returns The tab.
 */
export function StatusTab() {
  const status = useAdminStatus();
  const s = status.data;
  return (
    <SectionCard
      title="Status"
      description="Read from the running server"
      action={
        <Button variant="outline" onClick={() => void status.refetch()} disabled={status.isFetching}>
          <RefreshCw aria-hidden="true" />
          Refresh
        </Button>
      }
    >
      {status.isPending ? (
        <LoadingSection label="status" rows={4} />
      ) : status.isError ? (
        <LoadError message={errorMessage(status.error)} onRetry={() => void status.refetch()} />
      ) : (
        s && (
          <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-8 gap-y-3" aria-label="Server status">
            <dt className="text-muted-foreground">Version</dt>
            <dd className="m-0 font-mono">{s.version}</dd>
            <dt className="text-muted-foreground">Uptime</dt>
            <dd className="m-0">{`${formatUptime(s.uptime_seconds)} (since ${shortDate(s.started_at)})`}</dd>
            <dt className="text-muted-foreground">Database size</dt>
            <dd className="m-0">{formatBytes(s.database_size_bytes)}</dd>
            <dt className="text-muted-foreground">Last backup</dt>
            <dd className="m-0">
              {!s.backups_enabled
                ? "Off (no backup folder set)"
                : s.last_backup
                  ? `${shortDate(s.last_backup.at)} · ${formatBytes(s.last_backup.size_bytes)}`
                  : "None yet"}
            </dd>
          </dl>
        )
      )}
    </SectionCard>
  );
}
