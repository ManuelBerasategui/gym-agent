import { startSession } from "@/lib/plan";
import { bootAgent, getCalendar, interpretVoice } from "@/lib/agent";
(async () => {
  const b = await bootAgent();
  console.log("boot:", b.brief.title, "| sesión:", b.session?.title ?? "null", "| racha", b.streakDays, "| semana", b.weekDone + "/" + b.weekPlanned);
  console.log("headline:", b.brief.headline);
  const cal = await getCalendar(2026, 12);
  console.log("cal día 10:", JSON.stringify(cal[9]));
  const s = await startSession();
  for (const f of ["la máquina está ocupada", "listo, terminé", "hice tres series de diez con 12 kilos de press militar", "qué onda"])
    console.log("🎤", f, "=>", JSON.stringify(interpretVoice(f, s)).slice(0, 110));
})().catch((e) => { console.error("FALLO", e); process.exit(1); });
