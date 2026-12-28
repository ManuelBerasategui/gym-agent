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
    assert.match((await turn("Quiero que me armes mi rutina")).reply, /gimnasio/i);
    assert.match((await turn("Sí")).reply, /Elegí Full body/i);
    assert.match((await turn("Full body")).reply, /cardio o calistenia/i);
    assert.match((await turn("Sí")).reply, /Mandame un audio/i);
    assert.match((await turn("correr y lagartijas, 2 días por semana")).reply, /preferís que vayamos variando/i);
    assert.equal(state.asking, "setup_variety");
    assert.equal((await getPrefs()).routineVariety, "rotate");
    assert.match((await turn("Prefiero variar")).reply, /dejamos esta base/i);
    assert.equal(state.asking, "routine_ready");
    const prefs = await getPrefs();
    const daysWithFull = Object.entries(prefs.plan).filter(([, key]) => key === "full").map(([day]) => day);
    assert.equal(daysWithFull.length, 3);
    const extraNames = Object.values(prefs.trainingExtraItems).flat().map((item) => item.name);
    assert.ok(extraNames.includes("Correr"));
    assert.ok(extraNames.includes("Flexiones de brazos"));
    const today = await getDailyBrief();
    await getRoutine("full");
    session = await startSession("full");
    assert.ok(session.exercises.some(e => e.exercise.name === "Correr"));
    assert.ok(session.exercises.some(e => e.exercise.name === "Flexiones de brazos"));
    assert.ok(!session.exercises.some(e => e.exercise.name === "Dominadas"));
    assert.equal(today.templateKey, "full");
    await supabase.from("sessions").delete().eq("user_id", uid);
    await setPrefs({ trainingExtras: {}, trainingExtraItems: {} });
    session = await startSession("legs");
    state = EMPTY_CHAT;
    assert.match((await turn("Terminé")).reply, /Todavía faltan .* ¿Querés seguir o cerrar/i);
    assert.equal(state.asking, "finish_confirm");
    assert.match((await turn("Seguir")).reply, /seguimos/i);
    assert.equal((await supabase.from("sessions").select("status").eq("id", session.id).single()).data?.status, "active");
    assert.match((await turn("ahora hago dominadas")).reply, /Vas a hacer Sentadilla después o no/i);
    const confirm = await turn("No");
    assert.match(confirm.reply, /saco Sentadilla de hoy.*cu[aá]ntas series/i);
    const cali = session.exercises.find(e => /dominadas/i.test(e.exercise.name));
    assert.ok(cali);
    assert.equal(cali.targetSets, 0);
    assert.match((await turn("2")).reply, /repeticiones/i);
    assert.equal(session.exercises.find(e => e.id === cali.id)?.targetSets, 2);
    assert.match((await turn("12")).reply, /Todavía no anoté ninguna serie/i);
    assert.equal(session.exercises.find(e => e.id === cali.id)?.sets.length, 0);
    assert.match((await turn("hice una serie de dominadas, 12 repeticiones")).reply, /entrada en calor/i);
    assert.match((await turn("No")).reply, /Anoté 1 serie de Dominadas/i);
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
