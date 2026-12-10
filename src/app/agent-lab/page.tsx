"use client";
import { useEffect, useState } from "react";
import { bootAgent, getCalendar, interpretVoice } from "@/lib/agent";
import { startSession, setPrefs, showBriefNotification } from "@/lib/plan";
import { logSet, swapExercise, finishSession } from "@/lib/gym";
import { listen, logVoiceEntry, speechSupported } from "@/lib/voice";
import type { AgentBoot, CalendarDay, Session, SessionSummary, Feel } from "@/types/gym";

export default function AgentLab() {
  const [boot, setBoot] = useState<AgentBoot | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [cal, setCal] = useState<CalendarDay[]>([]);
  const [msg, setMsg] = useState("");
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [err, setErr] = useState("");

  const run = async (f: () => Promise<void>) => { setErr(""); try { await f(); } catch (e) { setErr(String((e as Error).message)); } };
  const reload = () => run(async () => {
    const b = await bootAgent(); setBoot(b); setSession(b.session);
    const d = new Date(); setCal(await getCalendar(d.getFullYear(), d.getMonth() + 1));
  });
  useEffect(() => { reload(); }, []);

  const current = session?.exercises.find((e) => e.sets.length < e.targetSets) ?? null;
  const hear = (t: string) => run(async () => {
    if (!session) throw new Error("Primero cargá la rutina");
    const intent = interpretVoice(t, session, current?.id);
    if (intent.type === "busy_machine") { if (!current) return; const r = await swapExercise(current.id); setSession(r.session); setMsg("🔄 " + r.message); }
    else if (intent.type === "finish") { setSummary(await finishSession(session.id)); setMsg("🏁 Sesión cerrada"); }
    else if (intent.type === "log") {
      if (intent.entry.missing.length) { setMsg(`❓ Me falta: ${intent.entry.missing.join(", ")} (entendí: ${intent.entry.exerciseName ?? "?"} ${intent.entry.sets}×${intent.entry.reps ?? "?"} @ ${intent.entry.weightKg ?? "?"}kg)`); return; }
      const r = await logVoiceEntry(intent.entry); setSession(r.session); setMsg(`✅ ${intent.entry.sets} series de ${intent.entry.exerciseName}. ${r.message}`);
    } else setMsg("🤷 No te entendí, probá de nuevo");
    setText("");
  });
  const feel = (f: Feel) => run(async () => {
    if (!current) return;
    const r = await logSet({ sessionExerciseId: current.id, reps: current.targetReps, weightKg: current.targetWeightKg, restSeconds: current.restSeconds, feel: f });
    setSession(r.session); setMsg("🤖 " + r.decision.message);
  });

  const card = "border border-zinc-700 rounded-xl p-4 mb-4";
  const btn = "bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg px-4 py-2 text-sm font-medium";
  return (
    <main className="max-w-xl mx-auto p-4 text-zinc-100 bg-zinc-950 min-h-screen">
      <h1 className="text-xl font-bold mb-1">Agent Lab</h1>
      <p className="text-xs text-zinc-400 mb-4">Pantalla de prueba del agente (no es la UI final)</p>
      {err && <div className="bg-red-900/50 rounded p-2 mb-3 text-sm">⚠️ {err}</div>}
      {msg && <div className="bg-zinc-800 rounded p-3 mb-4">{msg}</div>}

      {boot && <div className={card}>
        <div className="text-xs text-zinc-400">HOY · racha {boot.streakDays} · semana {boot.weekDone}/{boot.weekPlanned}</div>
        <div className="text-lg font-semibold">{boot.brief.title}</div>
        <div className="text-emerald-400 my-2">{boot.brief.headline}</div>
        <ul className="text-sm text-zinc-300 list-disc pl-5">{boot.brief.suggestions.map((s) => <li key={s.exerciseName}>{s.text}</li>)}</ul>
        <button className={btn + " mt-3"} onClick={() => showBriefNotification(boot.brief).then((ok) => setMsg(ok ? "🔔 Notificación enviada" : "Sin permiso de notificaciones"))}>Probar notificación</button>
      </div>}

      {boot && !session && <div className={card}>
        <div className="mb-2">No hay rutinas cargadas</div>
        <button className={btn} onClick={() => run(async () => { setSession(await startSession()); })}>Cargar la rutina de hoy</button>
      </div>}

      {session && <div className={card}>
        <div className="font-semibold mb-2">{session.title}</div>
        {session.exercises.map((e) => (
          <div key={e.id} className={"flex justify-between text-sm py-1 " + (e.id === current?.id ? "text-emerald-400 font-semibold" : "text-zinc-400")}>
            <span>{e.exercise.name}</span><span>{e.sets.length}/{e.targetSets} · {e.targetReps} × {e.targetWeightKg} kg</span>
          </div>))}
        {current && <div className="mt-3 text-sm">Ahora: <b>{current.exercise.name}</b> — ¿cómo estuvo la serie? (registra {current.targetReps} × {current.targetWeightKg} kg)
          <div className="flex gap-2 mt-2">{(["easy", "ok", "hard"] as Feel[]).map((f) => <button key={f} className={btn} onClick={() => feel(f)}>{f === "easy" ? "Fácil" : f === "ok" ? "Justo" : "Duro"}</button>)}
            <button className={btn + " !bg-zinc-700"} onClick={() => hear("la máquina está ocupada")}>Máquina ocupada</button></div></div>}
        <div className="mt-4 flex gap-2">
          <input className="flex-1 bg-zinc-900 border border-zinc-700 rounded px-3 py-2 text-sm" placeholder='Decí o escribí: "hice 4 series de 8 con 40 kilos de press banca"' value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && hear(text)} />
          <button className={btn} onClick={() => hear(text)}>Enviar</button>
          {boot?.prefs.visible.voice && <button className={btn + " !bg-blue-600"} disabled={!speechSupported() || listening}
            onClick={() => { setListening(true); listen((t) => { setText(t); hear(t); }, () => setListening(false)); }}>{listening ? "Escuchando…" : "🎤"}</button>}
        </div>
        {msg && <div className="bg-zinc-800 rounded p-3 mt-3 text-sm">{msg}</div>}
        <button className={btn + " !bg-zinc-700 mt-3"} onClick={() => hear("terminé")}>Terminar entrenamiento</button>
      </div>}

      {summary && <div className={card}><div className="font-semibold">Resumen</div>
        <div className="text-sm">{summary.totalSets} series · {summary.totalVolumeKg} kg de volumen · {summary.durationMinutes} min</div>
        <div className="text-emerald-400 text-sm">{summary.message}</div>
        <ul className="text-sm list-disc pl-5">{summary.exercises.map((e) => <li key={e.name}>{e.name}: mejor {e.bestWeightKg} kg · próxima arrancá en {e.nextStartWeightKg} kg</li>)}</ul></div>}

      {boot && <div className={card}><div className="font-semibold mb-2">Tu pantalla (qué querés ver)</div>
        {Object.entries(boot.prefs.visible).map(([k, v]) => (
          <label key={k} className="flex justify-between text-sm py-1"><span>{k}</span>
            <input type="checkbox" checked={v} onChange={(e) => run(async () => { const p = await setPrefs({ visible: { [k]: e.target.checked } }); setBoot({ ...boot, prefs: p }); })} /></label>))}
      </div>}

      {boot?.prefs.visible.calendar && <div className={card}><div className="font-semibold mb-2">Calendario (diciembre)</div>
        <div className="grid grid-cols-7 gap-1 text-xs text-center">{cal.map((d) => (
          <div key={d.date} title={d.plannedTitle ?? "descanso"} className={"rounded p-1 " + (d.isToday ? "ring-1 ring-emerald-400 " : "") + (d.done ? "bg-emerald-700" : d.planned ? "bg-zinc-800" : "bg-zinc-900 text-zinc-600")}>{Number(d.date.slice(8))}<div>{d.done ? "✓" : d.planned ? "•" : ""}</div></div>))}</div></div>}
    </main>
  );
}
