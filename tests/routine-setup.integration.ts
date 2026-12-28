import assert from "node:assert/strict";
import { sendToCoach } from "@/lib/chat";
import { ensureAuth } from "@/lib/gym";
import { getDailyBrief, startSession, getPrefs, saveProfile, setPrefs } from "@/lib/plan";
import { getRoutine } from "@/lib/routines";
import { supabase } from "@/lib/supabase";
import { EMPTY_CHAT, type ChatState, type Session } from "@/types/gym";

async function run() {
  const uid = await ensureAuth();
  let state: ChatState = EMPTY_CHAT;
  let session: Session | null = null;
  try {
    await supabase.from("sessions").delete().eq("user_id", uid);
    await supabase.from("user_routines").delete().eq("user_id", uid);
    await saveProfile({ daysPerWeek: 3, trainingModes: ["weights", "cardio", "calisthenics"] });
    await setPrefs({ routineVariety: "rotate", activityHabits: {}, trainingOverrides: {}, trainingExtras: {} });
    const turn = async (text: string) => {
      const result = await sendToCoach([{ role: "user", text }], state, { session, brief: await getDailyBrief() });
      state = result.state;
      session = result.finished ? null : result.session;
      return result;
    };
    assert.match((await turn("Quiero que me armes mi rutina")).reply, /todo el cuerpo en el gimnasio/i);
    assert.match((await turn("Sí")).reply, /full body o separada/i);
    assert.match((await turn("Full body")).reply, /cardio y calistenia/i);
    assert.match((await turn("Sí")).reply, /preferís que vayamos variando/i);
    assert.equal(state.asking, "setup_variety");
    assert.equal((await getPrefs()).routineVariety, "rotate");
    assert.match((await turn("Prefiero variar")).reply, /dejamos esta base/i);
    assert.equal(state.asking, "routine_ready");
    const prefs = await getPrefs();
    const daysWithFull = Object.entries(prefs.plan).filter(([, key]) => key === "full").map(([day]) => day);
    assert.equal(daysWithFull.length, 3);
    assert.equal(prefs.trainingExtras[daysWithFull[0] as keyof typeof prefs.trainingExtras]?.length, 2);
    const today = await getDailyBrief();
    await getRoutine("full");
    session = await startSession("full");
    assert.ok(session.exercises.some(e => e.exercise.name === "Correr"));
    assert.ok(session.exercises.some(e => e.exercise.name === "Flexiones de brazos"));
    assert.ok(session.exercises.some(e => e.exercise.name === "Dominadas"));
    assert.equal(today.templateKey, "full");
    await supabase.from("sessions").delete().eq("user_id", uid);
    await setPrefs({ trainingExtras: {} });
    session = await startSession("legs");
    state = EMPTY_CHAT;
    assert.match((await turn("Terminé")).reply, /Todavía faltan .* ¿Querés seguir o cerrar/i);
    assert.equal(state.asking, "finish_confirm");
    assert.match((await turn("Seguir")).reply, /seguimos/i);
    assert.equal((await supabase.from("sessions").select("status").eq("id", session.id).single()).data?.status, "active");
    assert.match((await turn("ahora hago dominadas")).reply, /Terminaste las .* series/i);
    const confirm = await turn("No");
    assert.match(confirm.reply, /cu[aá]ntas series/i);
    const cali = session.exercises.find(e => /dominadas/i.test(e.exercise.name));
    assert.ok(cali);
    assert.equal(cali.targetSets, 0);
    assert.match((await turn("2")).reply, /repeticiones/i);
    assert.equal(session.exercises.find(e => e.id === cali.id)?.targetSets, 2);
    assert.match((await turn("12")).reply, /Anoté 1 serie de Dominadas/i);
    const updated = session.exercises.find(e => e.id === cali.id);
    assert.equal(updated?.targetSets, 2);
    assert.equal(updated?.sets.length, 1);
    assert.equal(updated?.sets[0].reps, 12);
    assert.equal(updated?.sets[0].weightKg, 0);
    console.log("Rutina, extras y calistenia verificados.");
  } finally {
    await supabase.from("sessions").delete().eq("user_id", uid);
    await supabase.from("user_routines").delete().eq("user_id", uid);
    await supabase.from("user_prefs").delete().eq("user_id", uid);
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
