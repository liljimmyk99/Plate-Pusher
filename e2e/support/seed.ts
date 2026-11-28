/**
 * `npm run seed`: a demo admin on the running e2e stack with generic,
 * made-up library data to click around in (e2e/AGENTS.md). Workouts join
 * in M2. Prints the username and where the generated password was saved.
 *
 *   E2E_KEEP_STACK=1 npm test   # or: npm run stack:up
 *   npm run seed
 */
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drop, makeExercise, makeGroup, makeRoutine, makeSuperset, makeVariant, makeVariation, straight } from "./library.ts";
import { Api, createAccount, onboardSync } from "./stack.ts";

const account = createAccount("demo", { role: "admin", name: "Demo Lifter", onboarded: false });
onboardSync(account, "push_pull_legs");
const api = await Api.as(account);
const groups = Object.fromEntries((await api.json("GET", "/v1/routine-groups")).items.map((g: { name: string; id: string }) => [g.name, g.id]));

const bench = await makeExercise(api, "Bench Press", "Chest", { notes: "Shoulder blades back\nBar to mid-chest" });
const incline = await makeVariation(api, bench.id, "Incline");
const press = await makeExercise(api, "Overhead Press", "Shoulders", { secondary_muscle_group_ids: [] });
const dip = await makeExercise(api, "Dip", "Chest", { load: "bodyweight" });
const pushdown = await makeExercise(api, "Tricep Pushdown", "Arms");
const row = await makeExercise(api, "Cable Row", "Back");
const pullup = await makeExercise(api, "Pull-up", "Back", { load: "assisted" });
const curl = await makeExercise(api, "Bicep Curl", "Arms");
const curlIncline = await makeVariation(api, curl.id, "Incline bench");
const squat = await makeExercise(api, "Back Squat", "Legs");
const plank = await makeExercise(api, "Plank", "Cardio", { tracking: "duration" });

const v = {
  bench: await makeVariant(api, bench.variations[0].id, straight(4, 8, 135)),
  inclineBench: await makeVariant(api, incline.id, straight(3, 10, 95)),
  press: await makeVariant(api, press.variations[0].id, straight(3, 8, 75)),
  dip: await makeVariant(api, dip.variations[0].id, straight(3, 10, 0)),
  row: await makeVariant(api, row.variations[0].id, drop([12, 120], [10, 100], [8, 80])),
  pullup: await makeVariant(api, pullup.variations[0].id, straight(3, 8, 40)),
  curl14: await makeVariant(api, curl.variations[0].id, straight(3, 14, 25)),
  curl10: await makeVariant(api, curl.variations[0].id, straight(4, 10, 30)),
  squat: await makeVariant(api, squat.variations[0].id, straight(5, 5, 185)),
  plank: await makeVariant(api, plank.variations[0].id, { style: "straight", sets: 3, target_seconds: 60 }),
};
const arms = await makeSuperset(api, [
  { variationId: curlIncline.id, scheme: straight(3, 12, 20) },
  { variationId: pushdown.variations[0].id, scheme: straight(3, 12, 50) },
], "Arm finisher");

await makeRoutine(api, "Push A · Heavy", [{ variant_id: v.bench.id }, { variant_id: v.press.id }, { variant_id: v.dip.id }], groups.Push);
await makeRoutine(api, "Push B · Volume", [{ variant_id: v.inclineBench.id }, { superset_id: arms.id }], groups.Push);
await makeRoutine(api, "Pull A", [{ variant_id: v.row.id }, { variant_id: v.pullup.id }, { variant_id: v.curl14.id }], groups.Pull);
await makeRoutine(api, "Legs A", [{ variant_id: v.squat.id }, { variant_id: v.plank.id }], groups.Legs);
await makeGroup(api, "Extras");
await api.dispose();

const file = join(tmpdir(), `plate-pusher-seed-${account.username}.txt`);
writeFileSync(file, `${account.username}\n${account.password}\n`, { mode: 0o600 });
console.log(`Seeded ${account.username} on the e2e stack; password saved to ${file}`);
