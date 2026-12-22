/**
 * `npm run seed`: a demo admin with generic, made-up library data to click
 * around in (docs/demo-data.md), with a few weeks of finished workouts.
 *
 * By default it seeds the running e2e stack (`npm run stack:up` first) and
 * creates the account with the API's `user add` CLI in the container.
 * scripts/web.sh runs it against a native API instead, with
 * `E2E_BASE_URL=http://localhost:8080` and `SEED_SKIP_USER_ADD=1` (it creates
 * the account with the local binary).
 *
 * Safe to re-run: an account that already has exercises is left alone.
 *
 *   SEED_USERNAME   default demo
 *   SEED_PASSWORD   default demo-password-123 (made up, local stacks only)
 *   SEED_SIGN_IN_URL  the address printed at the end (default: the API's)
 */
import { drop, makeExercise, makeGroup, makeRoutine, makeSuperset, makeVariant, makeVariation, straight } from "./library.ts";
import { addUser, Api, BASE_URL } from "./stack.ts";
import { finishWorkout, logSet, startWorkout } from "./workouts.ts";

const account = {
  username: process.env.SEED_USERNAME || "demo",
  password: process.env.SEED_PASSWORD || "demo-password-123",
};

if (process.env.SEED_SKIP_USER_ADD !== "1") {
  try {
    addUser(account, { role: "admin", name: "Demo Lifter" });
    console.log(`Created the admin account ${account.username}`);
  } catch (err) {
    if (!String(err).includes("already taken")) throw err;
  }
}

const api = await Api.as(account);
try {
  const existing = await api.json<{ items: unknown[] }>("GET", "/v1/exercises?include_archived=true");
  if (existing.items.length > 0) {
    console.log(`${account.username} already has data; left it alone. To start over, see docs/demo-data.md ("Resetting").`);
  } else {
    await seed(api);
    console.log(`Seeded ${account.username} with demo data.`);
  }
} finally {
  await api.dispose();
}
console.log(`Sign in at ${process.env.SEED_SIGN_IN_URL || BASE_URL} with ${account.username} / ${account.password} (local test account).`);

/**
 * Fills an account with sample data: exercises, supersets, routines and eight weeks of finished
 * workouts. It chooses the Push / Pull / Legs split first if the account hasn't been onboarded.
 * @param api - The API client of the account to fill.
 */
async function seed(api: Api) {
  const me = await api.json<{ onboarded: boolean }>("GET", "/v1/me");
  if (!me.onboarded) await api.json("POST", "/v1/onboarding", { split: "push_pull_legs", weekly_goal: 3 });
  const groups = Object.fromEntries(
    (await api.json<{ items: { name: string; id: string }[] }>("GET", "/v1/routine-groups")).items.map((g) => [g.name, g.id]),
  );

  // Chest and shoulders
  const bench = await makeExercise(api, "Bench Press", ["Chest", "Shoulders", "Arms"], {
    notes: "Shoulder blades back\nBar to mid-chest",
  });
  const incline = await makeVariation(api, bench.id, "Incline", "Flat");
  const press = await makeExercise(api, "Overhead Press", "Shoulders", { notes: "Squeeze glutes\nHead through at the top" });
  const raise = await makeExercise(api, "Lateral Raise", "Shoulders");
  const dip = await makeExercise(api, "Dip", ["Chest", "Arms"], { load: "bodyweight" });
  // Back
  const row = await makeExercise(api, "Cable Row", "Back");
  const pulldown = await makeExercise(api, "Lat Pulldown", ["Back", "Arms"]);
  const wide = await makeVariation(api, pulldown.id, "Wide grip", "Close grip");
  const pullup = await makeExercise(api, "Pull-up", "Back", { load: "assisted", notes: "Full hang at the bottom" });
  // Arms
  const curl = await makeExercise(api, "Bicep Curl", "Arms");
  const curlIncline = await makeVariation(api, curl.id, "Incline bench", "Standing");
  const pushdown = await makeExercise(api, "Tricep Pushdown", "Arms");
  // Legs
  const squat = await makeExercise(api, "Back Squat", "Legs", { notes: "Brace before each rep\nKnees track over toes" });
  const rdl = await makeExercise(api, "Romanian Deadlift", ["Legs", "Back"]);
  const legPress = await makeExercise(api, "Leg Press", "Legs");
  // Cardio and core
  const plank = await makeExercise(api, "Plank", "Cardio", { tracking: "duration" });
  const bike = await makeExercise(api, "Bike Intervals", "Cardio", { tracking: "duration" });

  const v = {
    bench: await makeVariant(api, bench.variations[0].id, straight(4, 8, 135)),
    bench3x12: await makeVariant(api, bench.variations[0].id, straight(3, 12, 115)),
    inclineBench: await makeVariant(api, incline.id, straight(3, 10, 95)),
    press: await makeVariant(api, press.variations[0].id, straight(3, 8, 75)),
    raise: await makeVariant(api, raise.variations[0].id, drop([12, 20], [10, 15], [8, 10])),
    dip: await makeVariant(api, dip.variations[0].id, straight(3, 10, 0)),
    row: await makeVariant(api, row.variations[0].id, drop([12, 120], [10, 100], [8, 80])),
    pulldown: await makeVariant(api, pulldown.variations[0].id, straight(3, 10, 110)),
    widePulldown: await makeVariant(api, wide.id, straight(3, 12, 90)),
    pullup: await makeVariant(api, pullup.variations[0].id, straight(3, 8, 40)),
    curl14: await makeVariant(api, curl.variations[0].id, straight(3, 14, 25)),
    curl10: await makeVariant(api, curl.variations[0].id, straight(4, 10, 30)),
    squat: await makeVariant(api, squat.variations[0].id, straight(5, 5, 185)),
    rdl: await makeVariant(api, rdl.variations[0].id, straight(3, 8, 155)),
    legPress: await makeVariant(api, legPress.variations[0].id, straight(4, 12, 270)),
    plank: await makeVariant(api, plank.variations[0].id, { style: "straight", sets: 3, target_seconds: 60 }),
    bike: await makeVariant(api, bike.variations[0].id, { style: "straight", sets: 6, target_seconds: 30 }),
  };
  const arms = await makeSuperset(api, [
    { variationId: curlIncline.id, scheme: straight(3, 12, 20) },
    { variationId: pushdown.variations[0].id, scheme: straight(3, 12, 50) },
  ], "Arm finisher");

  const pushA = await makeRoutine(api, "Push A · Heavy", [{ variant_id: v.bench.id }, { variant_id: v.press.id }, { variant_id: v.dip.id }], groups.Push);
  await makeRoutine(api, "Push B · Volume", [{ variant_id: v.inclineBench.id }, { variant_id: v.bench3x12.id }, { variant_id: v.raise.id }, { superset_id: arms.id }], groups.Push);
  const pullA = await makeRoutine(api, "Pull A", [{ variant_id: v.row.id }, { variant_id: v.pullup.id }, { variant_id: v.curl14.id }], groups.Pull);
  await makeRoutine(api, "Pull B", [{ variant_id: v.widePulldown.id }, { variant_id: v.pulldown.id }, { variant_id: v.curl10.id }], groups.Pull);
  const legsA = await makeRoutine(api, "Legs A · Heavy", [{ variant_id: v.squat.id }, { variant_id: v.rdl.id }, { variant_id: v.plank.id }], groups.Legs);
  await makeRoutine(api, "Legs B · Volume", [{ variant_id: v.legPress.id }, { variant_id: v.rdl.id }], groups.Legs);
  await makeRoutine(api, "Conditioning", [{ variant_id: v.bike.id }, { variant_id: v.plank.id }]);
  await makeGroup(api, "Extras");

  // Eight weeks of finished workouts (Push, Pull, Legs on alternate days),
  // each time a little heavier (less assistance), so trends and PRs show (M3).
  /**
   * Finds a local calendar date in the past.
   * @param offset - How many days ago.
   * @returns The date as YYYY-MM-DD.
   */
  const day = (offset: number) => {
    const d = new Date();
    d.setDate(d.getDate() - offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const cycle = [pushA, pullA, legsA] as const;
  const offsets = [55, 53, 51, 48, 46, 44, 41, 39, 37, 34, 32, 30, 27, 25, 23, 20, 18, 16, 13, 11, 9, 6, 4];
  const times = new Map<string, number>();
  for (const [i, offset] of offsets.entries()) {
    const routine = cycle[i % cycle.length];
    const k = times.get(routine.id) ?? 0;
    times.set(routine.id, k + 1);
    const w = await startWorkout(api, day(offset), routine.id);
    for (const e of w.entries) {
      if (!e.variant) continue;
      const v = e.variant;
      /**
       * Moves a weight on for the routine's `k`th repeat: up, or down to no less than 0 on an
       * assisted variant.
       * @param weight - The planned weight, in hundredths of a pound.
       * @param step - The change per repeat, in hundredths of a pound.
       * @returns The weight to log.
       */
      const bump = (weight: number, step: number) => (v.load === "assisted" ? Math.max(0, weight - step * k) : weight + step * k);
      for (let n = 0; n < v.sets; n++) {
        const segments = v.style === "drop"
          ? v.steps.map((s: { reps: number; target_weight: number }) => ({ weight: bump(s.target_weight, 250), reps: s.reps }))
          : v.tracking === "duration"
            ? [{ weight: 0, seconds: v.target_seconds + 5 * k }]
            : [{ weight: bump(v.target_weight, 250), reps: Math.max(1, v.reps - (n === v.sets - 1 ? 1 : 0)) }];
        await logSet(api, w.id, e.id, segments);
      }
    }
    await finishWorkout(api, w.id);
  }
}
