import { errorMessage, useRevokeSession, useSessions } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { shortDate } from "@/lib/dates";

/** Signed-in devices: each session, Sign out per device, and Sign out everywhere else. */
export function DevicesSection() {
  const sessions = useSessions();
  const revoke = useRevokeSession();
  const list = sessions.data ?? [];
  const others = list.filter((s) => !s.current).length;
  return (
    <SectionCard
      title="Signed-in devices"
      description="Sign-ins last 30 days."
      action={
        <Button variant="outline" disabled={others === 0 || revoke.isPending} onClick={() => revoke.mutate("others")}>
          Sign out everywhere else
        </Button>
      }
    >
      {sessions.isPending ? (
        <LoadingSection label="devices" />
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {list.map((s) => (
            <li key={s.id} aria-label={s.device_label} className="flex flex-wrap items-center gap-2 rounded-lg border bg-background px-3 py-2">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-2 font-medium">
                  {s.device_label}
                  {s.current && <Badge variant="info">This device</Badge>}
                </span>
                <span className="text-[13px] text-muted-foreground">{`Signed in ${shortDate(s.created_at)} · last active ${shortDate(s.last_used_at)}`}</span>
              </span>
              {!s.current && (
                <Button size="sm" variant="ghost" aria-label={`Sign out ${s.device_label}`} onClick={() => revoke.mutate(s.id)}>
                  Sign out
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {(sessions.isError || revoke.isError) && <ErrorAlert>{errorMessage(sessions.error ?? revoke.error)}</ErrorAlert>}
    </SectionCard>
  );
}
