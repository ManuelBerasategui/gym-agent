// Ejecutar en una sesión anónima aislada con `npx tsx --env-file=.env.local tests/adaptive.integration.ts`.
import assert from "node:assert/strict";
import { sendToCoach } from "@/lib/chat";
import { countedExercises, currentSessionExercise } from "@/lib/adaptive";
import { ensureAuth } from "@/lib/gym";
import { getDailyBrief, startSession } from "@/lib/plan";
import { getRoutine, saveRoutine } from "@/lib/routines";
import { supabase } from "@/lib/supabase";
import { EMPTY_CHAT, type ChatState } from "@/types/gym";

async function run() {
  const uid = await ensureAuth();
  try {
    await saveRoutine("pull", [
      { name: "Remo sentado", sets: 3, reps: 10, weightKg: 30, known: true },
      { name: "Jalón al pecho", sets: 3, reps: 10, weightKg: 30, known: true },
      { name: "Curl de bíceps", sets: 3, reps: 10, weightKg: 10, known: true },
    ]);
    let session = await startSession("pull");
    const brief = await getDailyBrief("pull");
    let state: ChatState = EMPTY_CHAT;
    const turn = async (text: string) => {
      const result = await sendToCoach([{ role: "user", text }], state, { session, brief });
      assert.ok(result.session);
      session = result.session; state = result.state;
      return result.reply;
    };
    const row = (name: string) => session.exercises.find((e) => e.exercise.name === name);
    // Un ejercicio que no estaba se registra a la primera; el calor se pregunta una sola vez en el día.
    assert.match(await turn("hice una serie recién de vuelos llaterales, 7,5kg 12 repeticiones"), /Anoté serie 1.*entrada en calor/i);
    await turn("No");
    assert.deepEqual(row("Elevaciones laterales")?.sets.map((s) => [s.reps, s.weightKg]), [[12, 7.5]]);
    assert.equal((await getRoutine("pull")).items.length, 3, "la rutina guardada no se toca");
    assert.doesNotMatch(await turn("otra igual"), /entrada en calor/i);
    assert.match(await turn("fueron 10"), /Corregido/);
    assert.deepEqual(row("Elevaciones laterales")?.sets.map((s) => s.reps), [12, 10]);
    // Cambia en el momento, con una frase o solo con el nombre, y conserva lo hecho.
    for (const text of ["ahora voy a hacer sentadillas", "curl de bíceps", "sentadilla"]) assert.doesNotMatch(await turn(text), /después o no|\?/i);
    assert.equal(currentSessionExercise(session)?.exercise.name, "Sentadilla");
    assert.equal(row("Elevaciones laterales")?.sets.length, 2);
    await turn("hice 12, 10 y 8 con 50 kilos");
    assert.deepEqual(row("Sentadilla")?.sets.map((s) => [s.reps, s.weightKg]), [[12, 50], [10, 50], [8, 50]]);
    assert.match(await turn("remo sentado es el último"), /último/i);
    assert.deepEqual(countedExercises(session).map((e) => e.exercise.name).sort(), ["Elevaciones laterales", "Remo sentado", "Sentadilla"]);
    assert.match(await turn("Termine por hoy"), /cerré el entrenamiento: 5 series/i);
    // Sin rutina: se arma entrenando y queda guardada al cerrar.
    await supabase.from("sessions").delete().eq("user_id", uid);
    state = { ...EMPTY_CHAT, asking: "setup_start" };
    const first = await sendToCoach([{ role: "user", text: "Ya tengo una rutina" }], state, { session: null, brief });
    state = first.state; session = null as unknown as typeof session;
    assert.match(await turn("sí, bajo ahora"), /¿Con qué ejercicio arrancás/i);
    await turn("sentadilla"); await turn("hice 3 series de 10 con 60"); await turn("sí");
    assert.equal(row("Sentadilla")?.targetSets, 0);
    assert.equal(currentSessionExercise(session)?.exercise.name, "Sentadilla", "no se cierra solo");
    assert.match(await turn("terminé el entrenamiento"), /Guardé lo de hoy en tu rutina de piernas/i);
    assert.deepEqual((await getRoutine("legs")).items.map((i) => [i.name, i.sets, i.reps, i.weightKg]), [["Sentadilla", 3, 10, 60]]);
    console.log("Flujo adaptativo verificado.");
  } finally {
    await supabase.from("sessions").delete().eq("user_id", uid);
    await supabase.from("user_routines").delete().eq("user_id", uid);
    await supabase.from("user_prefs").delete().eq("user_id", uid);
  }
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
