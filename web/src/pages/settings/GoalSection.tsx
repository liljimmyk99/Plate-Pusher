import { errorMessage, useSetWeeklyGoal, useSettings } from "@/api";
import { GoalStepper } from "@/components/GoalStepper";
import { ErrorAlert } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

/**
 * Weekly workout goal (1–7), saved on the server as it changes, with a 7-day bar.
 *
 * @returns The section.
 */
export function GoalSection() {
  const settings = useSettings();
  const save = useSetWeeklyGoal();
  const goal = settings.data?.weekly_goal;
  // Beside the title on desktop; on a phone it gets its own full-width row.
  const mobile = useIsMobile();
  const stepper = goal !== undefined && <GoalStepper value={goal} onChange={(g) => save.mutate(g)} labelledBy="goal-title" />;
  return (
    <SectionCard
      id="goal-title"
      title="Weekly workout goal"
      description="Your streak counts weeks (Mon–Sun) that reach it. Changing it recounts past weeks."
      action={!mobile && stepper}
    >
      {goal !== undefined ? (
        <div className="flex flex-col gap-2">
          {mobile && stepper}
          <div aria-hidden="true" className="flex gap-1.5">
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <span key={d} className={cn("h-2 flex-1 rounded-full", d <= goal ? "bg-primary" : "bg-accent")} />
            ))}
          </div>
          <p className="m-0 text-meta text-muted-foreground">1 to 7 workouts. Today and streaks use it.</p>
          {save.isError && <ErrorAlert>{errorMessage(save.error)}</ErrorAlert>}
        </div>
      ) : settings.isError ? (
        <ErrorAlert>{errorMessage(settings.error)}</ErrorAlert>
      ) : (
        <LoadingSection label="weekly goal" rows={1} />
      )}
    </SectionCard>
  );
}
