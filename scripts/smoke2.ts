import { findTodaySession, startSession, getDailyBrief, getPrefs, setPrefs } from "@/lib/plan";
import { parseVoice, logVoiceEntry } from "@/lib/voice";
(async () => {
  console.log("hay rutina?", (await findTodaySession()) === null ? "no (estado vacío)" : "sí");
  console.log("prefs:", JSON.stringify((await getPrefs()).visible));
  console.log("oculto calendario ->", (await setPrefs({ visible: { calendar: false } })).visible.calendar);
  let b = await getDailyBrief("push");
  console.log("brief 1:", b.notificationTitle, "|", b.headline);
  const s = await startSession("push");
  console.log("sesión:", s.title, "->", s.exercises.map((e) => e.exercise.name).join(", "));
  for (const frase of [
    "hice cuatro series de ocho con cuarenta kilos de press banca",
    "press militar 3 por 10 con 12 y medio kilos",
    "hice 3 series de 12 con dos coma cinco kilos de elevaciones laterales",
    "hice tres series de remo",
  ]) {
    const v = parseVoice(frase, s);
    console.log("🎤", frase, "=>", v.exerciseName, `${v.sets}x${v.reps} @ ${v.weightKg}kg`, v.missing.length ? "FALTA " + v.missing : "");
  }
  const v = parseVoice("hice cuatro series de ocho con cuarenta kilos de press banca", s);
  const r = await logVoiceEntry(v, "easy");
  console.log("guardó", r.sets.length, "series ->", r.message);
  b = await getDailyBrief("push");
  console.log("brief 2:", b.headline);
  console.log(b.suggestions.map((x) => "  · " + x.text).join("\n"));
})().catch((e) => { console.error("FALLO", e); process.exit(1); });
