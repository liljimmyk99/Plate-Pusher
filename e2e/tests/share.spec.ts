/**
 * Sharing (use case 21, #202). User A shares a routine and a workout; user B
 * imports the routine, saves the workout as a routine, then undoes. Driven
 * through the API (the UI pieces are covered by Vitest); generic names only.
 */
import { expect, test } from "../support/fixtures";
import { groupIds, makeExercise, makeRoutine, makeVariant, straight } from "../support/library";
import { Api, createAccount } from "../support/stack";
import { loggedWorkout, reps } from "../support/workouts";

test("share a routine and a workout; the recipient imports a copy, saves the workout as a routine, then undoes", async ({
  account,
}) => {
  const a = await Api.as(account);
  await groupIds(a);
  const curl = await makeExercise(a, "Share Curl");
  const v = await makeVariant(a, curl.variations[0].id, straight(3, 10, 30));
  const routine = await makeRoutine(a, "Share Arms", [{ variant_id: v.id }]);
  const workout = await loggedWorkout(a, "2026-11-25", routine.id, [[reps(35, 10)]]);

  const routineShare = await a.json<any>("GET", `/v1/routines/${routine.id}/share`);
  expect(routineShare).toMatchObject({ format: "plate-pusher-share", version: 2, kind: "routine", includes_weights: true });
  const workoutShare = await a.json<any>("GET", `/v1/workouts/${workout.workout.id}/share`);
  expect(workoutShare.kind).toBe("workout");
  const bare = await a.json<any>("GET", `/v1/routines/${routine.id}/share?weights=false`);
  expect(bare.exercises[0].variations[0].variants[0].target_weight).toBeNull();

  const b = await Api.as(createAccount());
  const review = await b.json<any>("POST", "/v1/shares/preview", routineShare);
  expect(review.names.map((n: any) => [n.name, n.kind])).toEqual([["Share Curl", "new"]]);

  // A new name needs an answer first.
  const pending = await b.json<any>("POST", "/v1/shares/import", { share: routineShare }, 409);
  expect(pending.error.code).toBe("import_decisions_pending");

  const groups = await b.json<any>("GET", "/v1/muscle-groups");
  const arms = groups.items.find((g: any) => g.name === "Arms").id;
  const res = await b.json<any>("POST", "/v1/shares/import", {
    share: routineShare,
    resolutions: [{ name: "Share Curl", action: "new", muscle_group_ids: [arms] }],
  });
  const copy = await b.json<any>("GET", `/v1/routines/${res.routine_id}`);
  expect(copy.name).toBe("Share Arms");
  expect(copy.items).toHaveLength(1);

  // The shared workout is never written to B's history; Save as routine makes a routine from its working weights.
  const saved = await b.json<any>("POST", "/v1/shares/import", {
    share: workoutShare,
    save_as_routine: true,
    routine_name: "From shared workout",
  });
  expect(saved.routine_id).toBeTruthy();
  const history = await b.json<any>("GET", "/v1/workouts");
  expect(history.items).toHaveLength(0);

  // Undo removes the copy.
  await b.json("POST", `/v1/imports/${res.import_id}/undo`, {});
  expect((await b.get(`/v1/routines/${res.routine_id}`)).status()).toBe(404);

  await a.dispose();
  await b.dispose();
});
