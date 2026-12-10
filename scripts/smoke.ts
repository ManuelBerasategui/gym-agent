import { getTodaySession, logSet, swapExercise, finishSession } from "@/lib/gym";
(async () => {
  let s = await getTodaySession();
  console.log("sesión:", s.title, s.exercises.map((e) => `${e.exercise.name} ${e.targetWeightKg}kg`).join(" | "));
  const first = s.exercises[0];
  let r = await logSet({ sessionExerciseId: first.id, reps: 8, weightKg: first.targetWeightKg, restSeconds: 90, feel: "easy" });
  console.log("easy ->", r.decision.message, r.decision.next);
  r = await logSet({ sessionExerciseId: first.id, reps: 8, weightKg: r.decision.next!.weightKg, feel: "hard" });
  console.log("hard ->", r.decision.message, r.decision.next);
  const sw = await swapExercise(s.exercises[1].id);
  console.log("swap ->", sw.message, "|", sw.session.exercises[1].exercise.name);
  const again = await getTodaySession();
  console.log("misma sesión:", again.id === s.id, "series press:", again.exercises[0].sets.length);
  console.log("resumen:", JSON.stringify(await finishSession(s.id)));
})().catch((e) => { console.error("FALLO", e); process.exit(1); });
