import { RefreshCw } from "lucide-react";
import { FormField } from "@/components/FormField";
import { SectionCard } from "@/components/SectionCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useHealth } from "../../api";
import { version } from "../../../package.json";

/**
 * Settings → Server: the address this browser talks to, whether it answers, and both versions.
 *
 * @returns The card.
 */
export function ServerSection() {
  const health = useHealth();
  const checking = health.isFetching;
  return (
    <SectionCard
      title="Server"
      description="The Plate Pusher server this browser talks to."
      action={health.isPending ? undefined : <Badge variant="outline">{health.isSuccess ? "Connected" : "Unreachable"}</Badge>}
    >
      <div className="flex flex-col gap-4">
        <FormField label="Server URL" description="This is the address you opened.">
          {(control) => (
            <Input {...control} readOnly value={window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, "")} className="font-mono" />
          )}
        </FormField>
        {health.isError && !checking && (
          <p role="alert" className="m-0 text-sm text-danger-alert-foreground">
            Can’t reach the server. Check that it is running, then test the connection again.
          </p>
        )}
        <Button variant="outline" className="self-start" disabled={checking} onClick={() => void health.refetch()}>
          <RefreshCw aria-hidden="true" className={checking ? "animate-spin motion-reduce:animate-none" : undefined} />
          {checking ? "Testing…" : "Test connection"}
        </Button>
        <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Web app</dt>
          <dd className="m-0 font-mono">{version}</dd>
          <dt className="text-muted-foreground">API</dt>
          <dd className="m-0 font-mono">{health.data?.version ?? "—"}</dd>
        </dl>
      </div>
    </SectionCard>
  );
}
