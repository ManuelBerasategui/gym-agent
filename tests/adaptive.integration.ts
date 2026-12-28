// Ejecutar en una sesión anónima aislada con `npx tsx --env-file=.env.local tests/adaptive.integration.ts`.
import assert from "node:assert/strict";
import { sendToCoach } from "@/lib/chat";
import { ensureAuth, finishSession } from "@/lib/gym";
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
    assert.match(await turn("hice una serie recién de vuelos llaterales, 7,5kg 12 repeticiones"), /Vas a hacer .* después o no/i);
    assert.match(await turn("No, hoy no"), /entrada en calor/i);
    assert.match(await turn("No"), /cuántas series vas a hacer/i);
    const lateral = session.exercises.find((e) => e.exercise.name === "Elevaciones laterales");
    assert.ok(lateral);
    assert.equal(lateral.targetSets, 0);
    assert.equal(lateral.sets[0].weightKg, 7.5);
    assert.equal(lateral.sets[0].reps, 12);
    assert.equal((await getRoutine("pull")).items.length, 3);
    await turn("3");
    assert.equal(session.exercises.find((e) => e.id === lateral.id)?.targetSets, 3);
    assert.match(await turn("terminé otra serie de vuelos laterales"), /Asumí/);
    assert.equal(session.exercises.find((e) => e.id === lateral.id)?.sets[1].isEstimated, true);
    assert.match(await turn("recién hice sentadillas con 50kg"), /Vas a hacer .* después o no/i);
    assert.match(await turn("No, hoy no"), /cuántas series/i);
    assert.equal(session.exercises.find((e) => e.id === lateral.id)?.stoppedEarly, true);
    assert.match(await turn("3"), /repeticiones.*cada/i);
    await turn("12, 10, 8");
    assert.match(await turn("No"), /Anoté 3 series de Sentadilla/i);
    const squat = session.exercises.find((e) => e.exercise.name === "Sentadilla");
    assert.ok(squat);
    assert.deepEqual(squat.sets.map((s) => s.reps), [12, 10, 8]);
    assert.equal(squat.sets[0].weightKg, 50);
    assert.match(await turn("/reset rutina pull piernas"), /confirmar/i);
    await turn("sí");
    assert.equal((await getRoutine("legs")).items.length, 0);
    assert.equal(session.exercises.find((e) => e.id === lateral.id)?.sets.length, 2);
    await finishSession(session.id);
    session = await startSession("push"); state = EMPTY_CHAT;
    assert.match(await turn("hice 1 serie de press banca con 40kg 8 repeticiones"), /entrada en calor/i);
    assert.match(await turn("No"), /Anoté/);
    assert.match(await turn("hice 1 serie de sentadilla con 50kg 8 repeticiones"), /Vas a hacer .* después o no/i);
    assert.match(await turn("Después"), /entrada en calor/i);
    assert.match(await turn("No"), /Anoté/);
    const bench = session.exercises.find((e) => e.exercise.name === "Press banca");
    assert.equal(bench?.sets.length, 1);
    assert.equal(bench?.stoppedEarly, false);
    await saveRoutine("push", [{ name: "Elevaciones laterales", sets: 3, reps: 12, weightKg: 7.5, known: true }]);
    const yesterday = new Date(Date.now() - 86400000).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
    const { error: dateError } = await supabase.from("sessions").update({ session_date: yesterday }).eq("id", session.id);
    if (dateError) throw dateError;
    assert.match((await getDailyBrief("push")).headline, /Elevaciones laterales/);
    await saveRoutine("push", [{ name: "Press banca", sets: 4, reps: 8, weightKg: 42.5, known: true }]);
    session = await startSession("push"); state = EMPTY_CHAT;
    assert.match(await turn("recién termino sentadillas"), /Vas a hacer Press banca después o no/i);
    assert.match(await turn("No, hoy no"), /cuántas series hiciste/i);
    const benchDone = session.exercises.find((e) => e.exercise.name === "Press banca");
    assert.equal(benchDone?.sets.length, 0);
    assert.equal(benchDone?.stoppedEarly, true);
    await turn("2");
    assert.match(await turn("50kg 10 repeticiones"), /entrada en calor/i);
    assert.match(await turn("No"), /Anoté/);
    const { error: secondDateError } = await supabase.from("sessions").update({ session_date: yesterday }).eq("id", session.id);
    if (secondDateError) throw secondDateError;
    await saveRoutine("push", [
      { name: "Press banca", sets: 3, reps: 8, weightKg: 40, known: true },
      { name: "Press militar", sets: 3, reps: 10, weightKg: 12, known: true },
    ]);
    await saveRoutine("legs", [
      { name: "Sentadilla", sets: 3, reps: 10, weightKg: 50, known: true },
      { name: "Prensa", sets: 3, reps: 12, weightKg: 40, known: true },
    ]);
    session = await startSession("push"); state = EMPTY_CHAT;
    assert.match(await turn("recién termino sentadillas"), /Vas a hacer Press banca después o no/i);
    assert.match(await turn("No, hoy no"), /cuántas series hiciste/i);
    assert.equal(session.exercises.find((e) => e.exercise.name === "Press banca")?.stoppedEarly, true);
    assert.equal(session.exercises.find((e) => e.exercise.name === "Press banca")?.sets.length, 0);
    assert.ok(session.exercises.some((e) => e.exercise.name === "Press banca"));
    assert.ok(session.exercises.some((e) => e.exercise.name === "Sentadilla"));
    assert.ok(session.exercises.some((e) => e.exercise.name === "Press militar"));
    assert.equal((await getRoutine("push")).items.length, 2);
    await turn("2"); await turn("50kg 10 repeticiones");
    assert.match(await turn("No"), /Anoté/);
    await finishSession(session.id);
    await saveRoutine("push", [{ name: "Press banca", sets: 3, reps: 8, weightKg: 40, known: true }]);
    session = await startSession("pull"); state = EMPTY_CHAT;
    assert.match(await turn("voy a hacer vuelos laterales"), /Vas a hacer .* después o no/i);
    assert.match(await turn("Después"), /cuántas series vas a hacer/i);
    assert.match(await turn("8"), /repeticiones apuntamos/i);
    assert.match(await turn("perdón, 3 series voy a hacer"), /corrijo: 3 series/i);
    assert.equal(session.exercises.find((exercise) => exercise.exercise.name === "Elevaciones laterales")?.targetSets, 3);
    assert.equal(session.exercises.find((exercise) => exercise.exercise.name === "Elevaciones laterales")?.sets.length, 0);
    console.log("Flujo adaptativo verificado.");
  } finally {
    await supabase.from("sessions").delete().eq("user_id", uid);
    await supabase.from("user_routines").delete().eq("user_id", uid);
    await supabase.from("user_prefs").delete().eq("user_id", uid);
  }
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
