import { errorMessage, useSetWeeklyGoal, useSettings } from "@/api";
import { GoalStepper } from "@/components/GoalStepper";
import { ErrorAlert } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";

/** Weekly workout goal (1–7), saved on the server as it changes. */
export function GoalSection() {
  const settings = useSettings();
  const save = useSetWeeklyGoal();
  return (
    <SectionCard id="goal-title" title="Weekly workout goal" description="Your streak counts weeks (Mon–Sun) that hit this.">
      {settings.data ? (
        <div className="flex flex-col gap-2">
          <GoalStepper value={settings.data.weekly_goal} onChange={(g) => save.mutate(g)} labelledBy="goal-title" />
          <p className="m-0 text-[13px] text-muted-foreground">Changing the goal recounts past weeks too.</p>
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
