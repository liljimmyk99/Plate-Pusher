import { Trophy } from "lucide-react";
import type { PersonalRecord } from "@/api";
import { monthDay, prKindLabel, prPreviousLabel, prSubject, prValueLabel } from "@/lib/analytics";
import { SectionLabel } from "@/components/SectionLabel";

/**
 * Personal records as a list (#42): kind, exercise · variant, value, the previous best and the
 * date. On an exercise's own page (`withinExercise`) the exercise isn't named again, only the
 * scheme when the PR is one scheme's.
 *
 * @param props - The records, the list's name, and what to leave out.
 * @returns The list.
 */
export function PRList({
  prs,
  label = "Personal records",
  showDate = true,
  withinExercise = false,
}: {
  prs: PersonalRecord[];
  label?: string;
  showDate?: boolean;
  withinExercise?: boolean;
}) {
  return (
    <ul aria-label={label} className="m-0 flex list-none flex-col divide-y overflow-hidden rounded-xl border bg-background p-0">
      {prs.map((pr, i) => {
        const text = `${prKindLabel(pr)}: ${prSubject(pr)}, ${prValueLabel(pr)} (${prPreviousLabel(pr)})${showDate ? `, ${monthDay(pr.date)}` : ""}`;
        return (
          <li key={`${pr.workout_id}-${pr.scope}-${pr.kind}-${pr.variant_id ?? ""}-${pr.weight ?? ""}-${i}`} aria-label={text}
            className="flex items-center gap-3 px-3.5 py-2.5">
            <Trophy aria-hidden className="size-4 shrink-0 text-primary" />
            <span className="flex min-w-0 flex-1 flex-col">
              {withinExercise ? (
                <>
                  <span className="text-sm font-semibold">{prKindLabel(pr)}</span>
                  {pr.variant_label && <span className="text-xs text-muted-foreground tabular-nums">{pr.variant_label}</span>}
                </>
              ) : (
                <>
                  <SectionLabel>{prKindLabel(pr)}</SectionLabel>
                  <span className="truncate text-sm font-semibold">{prSubject(pr)}</span>
                </>
              )}
            </span>
            <span className="flex flex-col items-end text-right">
              <span className="font-heading font-semibold tabular-nums">{prValueLabel(pr)}</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {prPreviousLabel(pr)}
                {showDate && ` · ${monthDay(pr.date)}`}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
