"use client";
import { useEffect, useRef, useState } from "react";
import { sendToCoach } from "@/lib/chat";
import { listen, speechSupported } from "@/lib/voice";
import { EMPTY_CHAT } from "@/types/gym";
import type { AgentBoot, ChatMessage, ChatState, Session } from "@/types/gym";
import css from "./CoachChat.module.css";

type Props = {
  boot: AgentBoot;
  session: Session | null;
  onSession: (session: Session | null) => void; // refrescar la app cuando el coach cambia algo
  onFinished?: () => void;
};

/** Pantalla "Coach": inicio con sugerencias y chat. Ocupa el alto del contenedor. */
export default function CoachChat({ boot, session, onSession, onFinished }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [state, setState] = useState<ChatState>(EMPTY_CHAT);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { if (messages.length) end.current?.scrollIntoView({ block: "end" }); }, [messages, busy]);
  useEffect(() => () => stop.current?.(), []);

  const current = session?.exercises.find((e) => e.sets.length < e.targetSets) ?? null;
  const { brief } = boot;

  async function send(raw: string) {
    const value = raw.trim();
    if (!value || busy) return;
    const next: ChatMessage[] = [...messages, { role: "user", text: value }];
    setMessages(next); setText(""); setBusy(true);
    try {
      const r = await sendToCoach(next, state, { session, brief, currentExerciseId: current?.id });
      setState(r.state); onSession(r.finished ? null : r.session);
      setMessages([...next, { role: "agent", text: r.reply }]);
      if (r.finished) onFinished?.();
    } catch {
      setMessages([...next, { role: "agent", text: "No pude conectarme. Revisá tu conexión y probá de nuevo." }]);
    } finally { setBusy(false); }
  }
  function mic() {
    if (listening) { stop.current?.(); return; }
    if (!speechSupported()) { setMessages((m) => [...m, { role: "agent", text: "Este navegador no permite dictar. Escribime o probá con Chrome." }]); return; }
    setListening(true);
    stop.current = listen((t) => void send(t), () => setListening(false));
  }

  const main = session ? "Arrancar el entrenamiento" : brief.isRestDay ? "Armar mi rutina" : `Armar ${brief.title.toLowerCase()}`;
  const mainText = session ? "¿Qué toca hoy?" : brief.isRestDay ? "Armame una rutina" : `Armame una rutina de ${brief.title.toLowerCase()}`;
  const ideas = session
    ? ["¿Cuánto peso uso?", "La máquina está ocupada", "Quiero cambiar la rutina"]
    : ["Es mi primera vez, armame algo simple", "¿Cuántos días por semana entreno?", "Hoy quiero entrenar piernas"];

  return (
    <div className={css.wrap}>
      <h1 className={css.head}>Tu coach</h1>
      {current && <div className={css.progress}><b>{current.exercise.name}</b><span>{current.sets.length}/{current.targetSets} series, {current.targetReps} × {String(current.targetWeightKg).replace(".", ",")} kg</span></div>}
      <div className={css.scroll} aria-live="polite">
        {messages.length === 0 && <>
          <div className={css.hello}>
            <h2>{brief.isRestDay ? "Hoy te toca descansar" : `Hoy toca ${brief.title.toLowerCase()}`}</h2>
            <p>{brief.isRestDay ? "Si igual tenés ganas, armamos algo." : brief.headline}</p>
          </div>
          <button className={css.cta} disabled={busy} onClick={() => send(mainText)}>{main}</button>
          <p className={css.label}>O preguntame</p>
          {ideas.map((q) => <button key={q} className={css.ask} onClick={() => send(q)}>{q}<span aria-hidden>→</span></button>)}
        </>}
        {messages.map((m, i) => <div key={i} className={`${css.msg} ${m.role === "user" ? css.user : css.agent}`}>{m.text}</div>)}
        {busy && <div className={`${css.msg} ${css.agent}`}>Pensando…</div>}
        <div ref={end} />
      </div>
      {messages.length > 0 && session && <div className={css.chips}>
        {["Máquina ocupada", "¿Cuánto peso uso?", "Deshacer", "Terminé"].map((q) => <button key={q} disabled={busy} onClick={() => send(q)}>{q}</button>)}
      </div>}
      <form className={css.bar} onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <input aria-label="Mensaje para el coach" placeholder={session ? "Contame qué hiciste" : "¿Qué querés entrenar hoy?"} value={text} onChange={(e) => setText(e.target.value)} />
        {text.trim() || boot.prefs.visible.voice === false
          ? <button className={css.round} disabled={busy || !text.trim()} aria-label="Enviar"><svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6" /></svg></button>
          : <button type="button" className={`${css.round} ${listening ? css.on : ""}`} disabled={busy} onClick={mic} aria-label={listening ? "Dejar de escuchar" : "Hablar"}><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg></button>}
      </form>
    </div>
  );
}
