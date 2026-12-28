import assert from "node:assert/strict";
import { bikeVariant, cardioMetrics, distanceBetween } from "@/lib/cardio";
import { sendToCoach } from "@/lib/chat";
import { ensureAuth } from "@/lib/gym";
import { getDailyBrief } from "@/lib/plan";
import { supabase } from "@/lib/supabase";
import { EMPTY_CHAT, type ChatState, type Session } from "@/types/gym";

async function run() {
  assert.equal(bikeVariant("bici al aire libre"), "outdoor");
  assert.equal(bikeVariant("bicicleta fija"), "fixed");
  assert.deepEqual(cardioMetrics("3 horas hice"), { durationSeconds: 10800 });
  assert.deepEqual(cardioMetrics("una hora y 30 minutos, 12,5 km"), { durationSeconds: 5400, distanceKm: 12.5 });
  assert.deepEqual(cardioMetrics("45 segundos y 500 metros"), { durationSeconds: 45, distanceKm: 0.5 });
  assert.ok(distanceBetween({ latitude: 0, longitude: 0, timestamp: 1 }, { latitude: 0, longitude: 0.01, timestamp: 2 }) > 1);
  const uid = await ensureAuth();
  let session: Session | null = null;
  let state: ChatState = EMPTY_CHAT;
  try {
    const brief = await getDailyBrief();
    const turn = async (text: string) => {
      const r = await sendToCoach([{ role: "user", text }], state, { session, brief });
      session = r.finished ? null : r.session; state = r.state;
      return r.reply;
    };
    assert.match(await turn("recién hice bicicleta"), /aire libre o fija/);
    assert.match(await turn("libre"), /tiempo/);
    assert.match(await turn("3 horas hice"), /distancia/);
    assert.match(await turn("45 km"), /Anoté/);
    const first = (session as Session | null)?.exercises.find(e => e.exercise.name === "Bicicleta al aire libre");
    assert.equal(first?.sets[0].durationSeconds, 10800);
    assert.equal(first?.sets[0].distanceKm, 45);
    assert.match(await turn("No"), /solo por hoy/i);
    assert.match(await turn("voy a hacer bicicleta fija ahora"), /cronómetro/);
    assert.equal(state.asking, "cardio_tracking");
    assert.match(await turn("Terminé bicicleta fija, 20 minutos 10 segundos"), /distancia/);
    assert.match(await turn("no sé"), /Anoté/);
    console.log("Bicicleta y cronómetro verificados.");
  } finally {
    await supabase.from("sessions").delete().eq("user_id", uid);
    await supabase.from("user_prefs").delete().eq("user_id", uid);
  }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
