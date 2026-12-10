"use client";
import { useEffect, useRef, useState } from "react";
import { bootAgent, getCalendar } from "@/lib/agent";
import { startSession, setPrefs, showBriefNotification } from "@/lib/plan";
import { logSet } from "@/lib/gym";
import { chatTurn, openingMessages } from "@/lib/chat";
import { listen, speechSupported } from "@/lib/voice";
import type { AgentBoot, CalendarDay, ChatMessage, ChatState, Feel, Session } from "@/types/gym";
import { EMPTY_CHAT } from "@/types/gym";

export default function AgentLab() {
  const [boot, setBoot] = useState<AgentBoot | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [cal, setCal] = useState<CalendarDay[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [state, setState] = useState<ChatState>(EMPTY_CHAT);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [err, setErr] = useState("");
  const end = useRef<HTMLDivElement>(null);

  const agent = (t: string) => setChat((c) => [...c, { role: "agent", text: t }]);
  const run = async (f: () => Promise<void>) => { setErr(""); setBusy(true); try { await f(); } catch (e) { setErr(String((e as Error).message)); } finally { setBusy(false); } };

  useEffect(() => { run(async () => {
    const b = await bootAgent(); setBoot(b); setSession(b.session); setChat(openingMessages(b));
    const d = new Date(); setCal(await getCalendar(d.getFullYear(), d.getMonth() + 1));
  }); }, []);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth" }); }, [chat]);

  const current = session?.exercises.find((e) => e.sets.length < e.targetSets) ?? null;

  const send = (raw: string) => {
    const t = raw.trim(); if (!t || !boot) return;
    setText(""); setChat((c) => [...c, { role: "user", text: t }]);
    run(async () => {
      const r = await chatTurn(t, state, { session, brief: boot.brief, currentExerciseId: current?.id });
      setState(r.state); if (r.session) setSession(r.session); agent(r.reply);
    });
  };
  const feel = (f: Feel) => run(async () => {
    if (!current) return;
    setChat((c) => [...c, { role: "user", text: f === "easy" ? "Fácil" : f === "ok" ? "Justo" : "Duro" }]);
    const r = await logSet({ sessionExerciseId: current.id, reps: current.targetReps, weightKg: current.targetWeightKg, restSeconds: current.restSeconds, feel: f });
    setSession(r.session); agent(r.decision.message);
  });

  const btn = "bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-lg px-3 py-2 text-sm font-medium";
  const card = "border border-zinc-700 rounded-xl p-4 mb-4";
  return (
    <main className="max-w-xl mx-auto p-4 text-zinc-100 bg-zinc-950 min-h-screen">
      <h1 className="text-xl font-bold mb-3">Agent Lab <span className="text-xs text-zinc-500 font-normal">(prueba, no es la UI final)</span></h1>
      {err && <div className="bg-red-900/50 rounded p-2 mb-3 text-sm">⚠️ {err}</div>}

      {boot && !session && <div className={card}>
        <div className="mb-2">No hay rutinas cargadas</div>
        <button className={btn} onClick={() => run(async () => { const s = await startSession(); setSession(s); agent(`Listo, cargué ${s.title}. Arrancá y contame.`); })}>Cargar la rutina de hoy</button>
      </div>}

      {session && <div className={card}>
        <div className="font-semibold mb-1">{session.title}</div>
        {session.exercises.map((e) => (
          <div key={e.id} className={"flex justify-between text-sm py-0.5 " + (e.id === current?.id ? "text-emerald-400 font-semibold" : "text-zinc-400")}>
            <span>{e.exercise.name}</span><span>{e.sets.length}/{e.targetSets} · {e.targetReps} × {e.targetWeightKg} kg</span>
          </div>))}
      </div>}

      <div className={card + " space-y-2"}>
        <div className="max-h-80 overflow-y-auto space-y-2">
          {chat.map((m, i) => (
            <div key={i} className={m.role === "user" ? "flex justify-end" : "flex"}>
              <div className={"rounded-2xl px-3 py-2 text-sm whitespace-pre-line max-w-[85%] " + (m.role === "user" ? "bg-emerald-700" : "bg-zinc-800")}>{m.text}</div>
            </div>))}
          {busy && <div className="text-xs text-zinc-500">escribiendo…</div>}
          <div ref={end} />
        </div>
        {current && session && <div className="flex gap-2 flex-wrap pt-1">
          <span className="text-xs text-zinc-400 w-full">¿Cómo estuvo la serie de {current.exercise.name}?</span>
          {(["easy", "ok", "hard"] as Feel[]).map((f) => <button key={f} disabled={busy} className={btn} onClick={() => feel(f)}>{f === "easy" ? "Fácil" : f === "ok" ? "Justo" : "Duro"}</button>)}
        </div>}
        <div className="flex gap-2">
          <input className="flex-1 bg-zinc-900 border border-zinc-700 rounded px-3 py-2 text-sm" placeholder="Escribile al agente…" value={text}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send(text)} />
          <button className={btn} disabled={busy} onClick={() => send(text)}>Enviar</button>
          {boot?.prefs.visible.voice && <button className={btn + " !bg-blue-600"} disabled={!speechSupported() || listening || busy}
            onClick={() => { setListening(true); listen((t) => send(t), () => setListening(false)); }}>{listening ? "…" : "🎤"}</button>}
        </div>
        <div className="flex gap-2 flex-wrap text-xs">
          {["¿Qué toca hoy?", "¿Cuánto peso uso?", "Máquina ocupada", "Deshacer", "Terminé"].map((q) =>
            <button key={q} className="border border-zinc-700 rounded-full px-3 py-1 text-zinc-300" onClick={() => send(q)}>{q}</button>)}
          {boot && <button className="border border-zinc-700 rounded-full px-3 py-1 text-zinc-300" onClick={() => showBriefNotification(boot.brief)}>🔔 Probar aviso</button>}
        </div>
      </div>

      {boot && <div className={card}><div className="font-semibold mb-2">Tu pantalla (qué querés ver)</div>
        {Object.entries(boot.prefs.visible).map(([k, v]) => (
          <label key={k} className="flex justify-between text-sm py-1"><span>{k}</span>
            <input type="checkbox" checked={v} onChange={(e) => run(async () => { const p = await setPrefs({ visible: { [k]: e.target.checked } }); setBoot({ ...boot, prefs: p }); })} /></label>))}
      </div>}
      {boot?.prefs.visible.calendar && <div className={card}><div className="font-semibold mb-2">Calendario</div>
        <div className="grid grid-cols-7 gap-1 text-xs text-center">{cal.map((d) => (
          <div key={d.date} title={d.plannedTitle ?? "descanso"} className={"rounded p-1 " + (d.isToday ? "ring-1 ring-emerald-400 " : "") + (d.done ? "bg-emerald-700" : d.planned ? "bg-zinc-800" : "bg-zinc-900 text-zinc-600")}>{Number(d.date.slice(8))}<div>{d.done ? "✓" : d.planned ? "•" : ""}</div></div>))}</div></div>}
    </main>
  );
}
