import { errorMessage, useDecideTarget, type TargetPrompt, type WorkoutEntry } from "@/api";
import { Button } from "@/components/ui/button";
import { entryLoad, entryName } from "@/lib/logging";
import { formatDuration, formatWeight, type LoadType } from "@/lib/weight";
import { toast } from "@/lib/toast";
import { SectionLabel } from "@/components/SectionLabel";


/**
 * One variant's difference: "Update target to 140?" or the drop steps side by side.
 *
 * @param props - The prompt, whether to name the variant, and its load type.
 * @returns The question.
 */
function PromptBody({ p, named, load }: { p: TargetPrompt; named: boolean; load: LoadType }) {
  /**
   * A weight in words, for this load type.
   *
   * @param n - The weight in hundredths of a pound; none counts as 0.
   * @returns The text.
   */
  const w = (n: number | null | undefined) => formatWeight(n ?? 0, load);
  const who = named ? `${p.display_name}: ` : "";
  if (p.style === "drop") {
    const cur = p.current_steps ?? [];
    const got = p.logged_steps ?? [];
    return (
      <div className="flex flex-col gap-1.5">
        {named && <span className="text-sm font-semibold">{p.display_name}</span>}
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-info-alert-border bg-background/40 p-2.5">
            <div className="text-xs font-semibold text-muted-foreground">Target</div>
            <ol aria-label={`${p.display_name} target steps`} className="m-0 mt-1 list-none p-0 font-mono text-meta leading-relaxed tabular-nums">
              {cur.map((x, i) => (
                <li key={i}>{w(x)}</li>
              ))}
            </ol>
          </div>
          <div className="rounded-lg border border-secondary bg-background/40 p-2.5">
            <div className="text-xs font-semibold text-info-alert-foreground">You lifted</div>
            <ol aria-label={`${p.display_name} lifted steps`} className="m-0 mt-1 list-none p-0 font-mono text-meta leading-relaxed tabular-nums">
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

/**
 * "Keep 135" for one straight prompt; "Keep" otherwise.
 *
 * @param prompts - The entry's prompts.
 * @param entry - The entry.
 * @returns The button's text.
 */
function keepLabel(prompts: TargetPrompt[], entry: WorkoutEntry) {
  const [p] = prompts;
  /**
   * A weight in words, for the prompted variant's load type.
   *
   * @param n - The weight in hundredths of a pound; none counts as 0.
   * @returns The text.
   */
  const w = (n: number | null) => formatWeight(n ?? 0, entryLoad(entry, p.variant_id));
  if (prompts.length !== 1 || p.style === "drop") return "Keep";
  return p.current_seconds != null ? `Keep ${formatDuration(p.current_seconds)}` : `Keep ${w(p.current_weight)}`;
}

/**
 * The target prompt (use case 9): what was lifted differs from the target load, so Update or Keep
 * it. Inline, never a blocking dialog. The answer only changes the target; the logged weights are
 * kept either way.
 *
 * @param props - The workout's id, the entry, and the text above the question (the entry's name
 *   by default).
 * @returns The card.
 */
export function TargetPromptCard({ workoutId, entry, eyebrow }: { workoutId: string; entry: WorkoutEntry; eyebrow?: string }) {
  const decide = useDecideTarget();
  const prompts = entry.target_prompts;
  /**
   * Sends the answer, for all of the entry's prompts at once.
   *
   * @param decision - Whether to update the target or keep it.
   */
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
        <PromptBody key={p.variant_id} p={p} named={prompts.length > 1} load={entryLoad(entry, p.variant_id)} />
      ))}
      <div className="flex gap-2">
        <Button variant="secondary" className="h-12 flex-1" disabled={decide.isPending} onClick={() => answer("update")}>
          {prompts.length === 1 && prompts[0].style !== "drop" ? "Update" : "Update target"}
        </Button>
        <Button variant="outline" className="h-12 flex-1 bg-transparent" disabled={decide.isPending} onClick={() => answer("keep")}>
          {keepLabel(prompts, entry)}
        </Button>
      </div>
    </section>
  );
}
