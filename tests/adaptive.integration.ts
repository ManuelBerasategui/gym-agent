// Ejecutar en una sesión anónima aislada con `npx tsx --env-file=.env.local tests/adaptive.integration.ts`.
import assert from "node:assert/strict";
import { sendToCoach } from "@/lib/chat";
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
    assert.match(await turn("hice una serie recién de vuelos llaterales, 7,5kg 12 repeticiones"), /cuántas series/i);
    const lateral = session.exercises.find((e) => e.exercise.name === "Elevaciones laterales");
    assert.ok(lateral);
    assert.equal(lateral.targetSets, 0);
    assert.equal(lateral.sets[0].weightKg, 7.5);
    assert.equal(lateral.sets[0].reps, 12);
    assert.equal((await getRoutine("pull")).items.length, 3);
    await turn("3");
    assert.equal(session.exercises.find((e) => e.id === lateral.id)?.targetSets, 3);
    assert.match(await turn("/reset rutina pull piernas"), /confirmar/i);
    await turn("sí");
    assert.equal((await getRoutine("legs")).items.length, 0);
    assert.equal(session.exercises.find((e) => e.id === lateral.id)?.sets.length, 1);
    console.log("Flujo adaptativo verificado.");
  } finally {
    await supabase.from("sessions").delete().eq("user_id", uid);
    await supabase.from("user_routines").delete().eq("user_id", uid);
    await supabase.from("user_prefs").delete().eq("user_id", uid);
  }
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
