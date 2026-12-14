import { errorMessage, useDecideTarget, type TargetPrompt, type WorkoutEntry } from "@/api";
import { Button } from "@/components/ui/button";
import { entryName } from "@/lib/logging";
import { formatDuration, formatPounds } from "@/lib/weight";
import { toast } from "@/lib/toast";
import { SectionLabel } from "@/components/SectionLabel";

const w = (n: number | null | undefined) => formatPounds(n ?? 0);

/** One variant's difference: "Update target to 140?" or the drop steps side by side. */
function PromptBody({ p, named }: { p: TargetPrompt; named: boolean }) {
  const who = named ? `${p.exercise_name}: ` : "";
  if (p.style === "drop") {
    const cur = p.current_steps ?? [];
    const got = p.logged_steps ?? [];
    return (
      <div className="flex flex-col gap-1.5">
        {named && <span className="text-sm font-semibold">{p.exercise_name}</span>}
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-info-alert-border bg-background/40 p-2.5">
            <div className="text-[11px] font-semibold text-muted-foreground">Target</div>
            <ol aria-label={`${p.exercise_name} target steps`} className="m-0 mt-1 list-none p-0 font-mono text-[13px] leading-relaxed tabular-nums">
              {cur.map((x, i) => (
                <li key={i}>{w(x)}</li>
              ))}
            </ol>
          </div>
          <div className="rounded-lg border border-secondary bg-background/40 p-2.5">
            <div className="text-[11px] font-semibold text-info-alert-foreground">You lifted</div>
            <ol aria-label={`${p.exercise_name} lifted steps`} className="m-0 mt-1 list-none p-0 font-mono text-[13px] leading-relaxed tabular-nums">
              {got.map((x, i) => (
                <li key={i} className={x !== cur[i] ? "text-info" : undefined}>
                  {w(x)}
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    );
  }
  if (p.logged_seconds != null) {
    return <p className="m-0 font-semibold">{`${who}Update target to ${formatDuration(p.logged_seconds)}?`}</p>;
  }
  return <p className="m-0 font-semibold">{`${who}Update target to ${w(p.logged_weight)}?`}</p>;
}

/** "Keep 135" for one straight prompt; "Keep" otherwise. */
function keepLabel(prompts: TargetPrompt[]) {
  const [p] = prompts;
  if (prompts.length !== 1 || p.style === "drop") return "Keep";
  return p.current_seconds != null ? `Keep ${formatDuration(p.current_seconds)}` : `Keep ${w(p.current_weight)}`;
}

/**
 * The target prompt (use case 9): what was lifted differs from the target
 * load, so Update or Keep it. Inline, never a blocking dialog. The answer
 * only changes the target; the logged weights are kept either way.
 */
export function TargetPromptCard({ workoutId, entry, eyebrow }: { workoutId: string; entry: WorkoutEntry; eyebrow?: string }) {
  const decide = useDecideTarget();
  const prompts = entry.target_prompts;
  const answer = (decision: "update" | "keep") =>
    decide.mutate(
      { workoutId, entryId: entry.id, decision },
      {
        onSuccess: () => decision === "update" && toast(`Target updated for ${entryName(entry)}.`),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  const name = entryName(entry);
  return (
    <section
      aria-label={`Target prompt, ${name}`}
      className="flex flex-col gap-2.5 rounded-xl border border-info-alert-border bg-info-alert p-3.5"
    >
      <SectionLabel as="div" className="text-info-alert-foreground">{eyebrow ?? name}</SectionLabel>
      {prompts.map((p) => (
        <PromptBody key={p.variant_id} p={p} named={prompts.length > 1} />
      ))}
      <div className="flex gap-2">
        <Button variant="secondary" className="h-12 flex-1" disabled={decide.isPending} onClick={() => answer("update")}>
          {prompts.length === 1 && prompts[0].style !== "drop" ? "Update" : "Update target"}
        </Button>
        <Button variant="outline" className="h-12 flex-1 bg-transparent" disabled={decide.isPending} onClick={() => answer("keep")}>
          {keepLabel(prompts)}
        </Button>
      </div>
    </section>
  );
}
