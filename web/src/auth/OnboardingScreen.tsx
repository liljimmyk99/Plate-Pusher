import { RadioGroup } from "@/components/ui/radio-group";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ApiError, errorMessage, meQueryKey, unwrap, useApi, type Schemas } from "@/api";
import { Brand } from "@/components/Brand";
import { GoalStepper } from "@/components/GoalStepper";
import { ErrorAlert } from "@/components/LoadError";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Split = Schemas["Split"];

/** The five splits, each with the routine groups it creates (root AGENTS.md §6, use case 14). */
const SPLITS: readonly { value: Split; name: string; groups: string[] }[] = [
  { value: "body_part", name: "Body-part split", groups: ["Legs", "Chest", "Back", "Shoulders", "Arms"] },
  { value: "push_pull_legs", name: "Push / Pull / Legs", groups: ["Push", "Pull", "Legs"] },
  { value: "upper_lower", name: "Upper / Lower", groups: ["Upper", "Lower"] },
  { value: "full_body", name: "Full body", groups: ["Full Body A", "Full Body B"] },
  { value: "custom", name: "Custom", groups: [] },
];

/**
 * First sign-in (use case 14): choose a split, which creates an empty routine group per day of it,
 * and the weekly goal. One screen; Skip is Custom with the default goal.
 *
 * @returns The page.
 */
export function OnboardingScreen() {
  const api = useApi();
  const queryClient = useQueryClient();
  const [split, setSplit] = useState<Split>("body_part");
  const [goal, setGoal] = useState(3);
  const done = useMutation({
    mutationFn: (body: { split: Split; weekly_goal: number }) => unwrap(api.POST("/v1/onboarding", { body })),
    onSuccess: (me) => queryClient.setQueryData(meQueryKey, me),
    onError: (err) => {
      // Already onboarded elsewhere: just reload who we are.
      if (err instanceof ApiError && err.code === "already_onboarded") void queryClient.invalidateQueries({ queryKey: meQueryKey });
    },
  });
  useEffect(() => {
    document.title = "Choose your split · Plate Pusher";
  }, []);
  return (
    <main className="flex min-h-screen flex-col items-center bg-background px-4 py-10 text-foreground">
      <div className="flex w-full max-w-3xl flex-col gap-7">
        <Brand />
        <div className="flex flex-col gap-1.5">
          <h1 className="m-0 font-heading text-3xl font-semibold tracking-[-0.02em]">Which split do you follow?</h1>
          <p className="m-0 text-muted-foreground">We'll create an empty routine group for each day of it. Rename, delete or add to them any time.</p>
        </div>
        <RadioGroup.Root value={split} onValueChange={(v) => setSplit(v as Split)} aria-label="Split" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {SPLITS.map((s) => (
            <RadioGroup.Item
              key={s.value}
              value={s.value}
              className={cn(
                "flex min-h-28 flex-col items-start gap-2.5 rounded-xl border bg-card p-4 text-left focus-visible:ring-[3px] focus-visible:ring-ring/35 focus-visible:outline-none",
                split === s.value ? "border-primary bg-primary/5" : "hover:bg-accent",
              )}
            >
              <span className="font-semibold">{s.name}</span>
              {s.groups.length ? (
                <span className="flex flex-wrap gap-1.5">
                  {s.groups.map((g) => (
                    <span key={g} className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
                      {g}
                    </span>
                  ))}
                </span>
              ) : (
                <span className="text-sm text-muted-foreground">No groups. Build your own.</span>
              )}
            </RadioGroup.Item>
          ))}
        </RadioGroup.Root>
        <section aria-labelledby="goal-heading" className="flex flex-col gap-2 rounded-xl border bg-card p-4">
          <h2 id="goal-heading" className="m-0 text-base font-semibold">
            Weekly workout goal
          </h2>
          <p className="m-0 text-sm text-muted-foreground">Your streak counts weeks that hit this goal</p>
          <GoalStepper value={goal} onChange={setGoal} labelledBy="goal-heading" />
        </section>
        {done.isError && <ErrorAlert>{errorMessage(done.error)}</ErrorAlert>}
        <div className="flex justify-end gap-3">
          <Button variant="ghost" className="h-12" disabled={done.isPending} onClick={() => done.mutate({ split: "custom", weekly_goal: 3 })}>
            Skip
          </Button>
          <Button className="h-12 px-6" disabled={done.isPending} onClick={() => done.mutate({ split, weekly_goal: goal })}>
            Continue
          </Button>
        </div>
      </div>
    </main>
  );
}
