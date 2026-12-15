"use client";
import { useEffect, useRef, useState } from "react";
import { sendToCoach } from "@/lib/chat";
import { ensureAuth } from "@/lib/gym";
import { saveProfile } from "@/lib/plan";
import { listenHold, speechSupported, wordsToDigits } from "@/lib/voice";
import { EMPTY_CHAT } from "@/types/gym";
import type { AgentBoot, ChatMessage, ChatState, Session } from "@/types/gym";
import css from "./CoachChat.module.css";

type SavedConversation = { messages: ChatMessage[]; state: ChatState; date: string; sessionId: string | null };

type Props = {
  boot: AgentBoot;
  session: Session | null;
  onSession: (session: Session | null) => void; // refrescar la app cuando el coach cambia algo
  onStartTraining?: () => void;
  onViewRoutine?: () => void;
  onFinished?: () => void;
  onRestTimer?: (seconds: number) => void;
  conversationScope?: string;
};

/** Pantalla "Coach": inicio con sugerencias y chat. Ocupa el alto del contenedor. */
export default function CoachChat({ boot, session, onSession, onStartTraining, onViewRoutine, onFinished, onRestTimer, conversationScope }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [state, setState] = useState<ChatState>(EMPTY_CHAT);
  const [chatReady, setChatReady] = useState(false);
  const [text, setText] = useState("");
  const [manualEntry, setManualEntry] = useState<"weight" | "reps" | null>(null);
  const [cardioOffer, setCardioOffer] = useState<string | null>(null);
  const [cardioDistancePending, setCardioDistancePending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const storeKey = useRef<string | null>(null);
  const initialContext = useRef({ date: boot.brief.date, sessionId: session?.id ?? null });
  useEffect(() => { if (messages.length) end.current?.scrollIntoView({ block: "end" }); }, [messages, busy]);
  useEffect(() => () => stop.current?.(), []);

  useEffect(() => {
    let cancelled = false;
    void ensureAuth().then((userId) => {
      const key = `gym-agent-coach-v1:${userId}${conversationScope ? `:session:${conversationScope}` : ""}`;
      try {
        const raw = window.localStorage.getItem(key);
        if (raw) {
          const saved = JSON.parse(raw) as SavedConversation;
          if (Array.isArray(saved.messages)) {
            if (!cancelled) setMessages(saved.messages.slice(-80));
            if (saved.date === initialContext.current.date && saved.sessionId === initialContext.current.sessionId && saved.state?.pending !== undefined && !cancelled) {
              setState(saved.state);
            }
          }
        }
      } catch { /* Si el almacenamiento local está dañado, el chat sigue disponible. */ }
      if (!cancelled) { storeKey.current = key; setChatReady(true); }
    }).catch(() => { if (!cancelled) setChatReady(true); });
    return () => { cancelled = true; };
  }, [conversationScope]);

  useEffect(() => {
    if (!chatReady || !storeKey.current) return;
    try {
      const saved: SavedConversation = { messages: messages.slice(-80), state, date: boot.brief.date, sessionId: session?.id ?? null };
      window.localStorage.setItem(storeKey.current, JSON.stringify(saved));
    } catch { /* La conversación sigue funcionando aunque el dispositivo no permita guardarla. */ }
  }, [boot.brief.date, chatReady, messages, session?.id, state]);

  const current = session?.exercises.find((e) => e.sets.length < e.targetSets) ?? null;
  const { brief } = boot;
  const lastCoachText = messages.at(-1)?.role === "agent" ? messages.at(-1)?.text ?? "" : "";
  const manualEntryKind = /peso|kilos?|kg/i.test(lastCoachText) ? "weight" : /repeticiones|reps|repes/i.test(lastCoachText) ? "reps" : null;
  const profile = boot.prefs.profile;
  const goalLabel = profile.goal === "strength" ? "ganar fuerza" : profile.goal === "hypertrophy" ? "ganar músculo" : profile.goal === "endurance" ? "mejorar mi resistencia" : null;
  const profileDetails = [
    goalLabel,
    profile.daysPerWeek ? `puedo ir ${profile.daysPerWeek} días por semana` : null,
    profile.heightCm ? `mido ${profile.heightCm} cm` : null,
    profile.weightKg ? `peso ${String(profile.weightKg).replace(".", ",")} kg` : null,
  ].filter(Boolean).join(", ");
  const buildRoutineText = `Quiero que me armes una rutina de ${brief.isRestDay ? "cuerpo completo" : brief.title.toLowerCase()} teniendo en cuenta mi perfil${profileDetails ? `: ${profileDetails}` : ""}. Guardala para poder empezar ahora y verla en Hoy.`;

  async function send(raw: string) {
    const typed = raw.trim();
    const value = typed && manualEntry ? `${typed} ${manualEntry === "weight" ? "kg" : "repeticiones"}` : typed;
    if (!value || busy || !chatReady) return;
    setManualEntry(null);
    const normalized = value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (cardioDistancePending) {
      const km = wordsToDigits(normalized).match(/\b(\d+(?:[.,]\d+)?)\b/)?.[1]?.replace(",", ".");
      if (!km || Number(km) <= 0) {
        const next = [...messages, { role: "user" as const, text: value }, { role: "agent" as const, text: "No pude leer la distancia. Decime solo el número de kilómetros, por ejemplo: 5 km." }];
        setMessages(next); persistConversation(next, state, session?.id ?? null); return;
      }
      const next = [...messages, { role: "user" as const, text: value }, { role: "agent" as const, text: `Entendí ${km} km de ${cardioDistancePending.toLowerCase()}. Todavía no lo guardé en tu historial: el registro actual de cardio usa minutos, así que no voy a mezclar unidades.` }];
      setCardioDistancePending(null); setMessages(next); persistConversation(next, state, session?.id ?? null); return;
    }
    if (onRestTimer && /(descanso|timer|temporizador|reloj)/.test(normalized)) {
      const timed = wordsToDigits(normalized.replace(/(\d+|[a-z]+)\s+minutos?\s+y\s+medio\b/, "$1 y medio minutos"));
      const clock = timed.match(/\b(\d{1,2}):(\d{2})\b/);
      const minutes = timed.match(/(\d+(?:[.,]\d+)?)\s*(?:minutos?|mins?|m)\b/);
      const seconds = timed.match(/(\d+)\s*(?:segundos?|segs?|s)\b/);
      const duration = clock ? Number(clock[1]) * 60 + Number(clock[2]) : minutes ? Math.round(Number(minutes[1].replace(",", ".")) * 60) : seconds ? Number(seconds[1]) : 0;
      if (duration >= 10 && duration <= 3600) {
        onRestTimer(duration);
        const next = [...messages, { role: "user" as const, text: value }, { role: "agent" as const, text: `Dale, puse ${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, "0")} de descanso.` }];
        setMessages(next); setText(""); persistConversation(next, state, session?.id ?? null); return;
      }
    }
    const next: ChatMessage[] = [...messages, { role: "user", text: value }];
    setMessages(next); setText(""); setBusy(true);
    persistConversation(next, state, session?.id ?? null);
    try {
      const r = await sendToCoach(next, state, { session, brief, currentExerciseId: current?.id });
      setState(r.state); onSession(r.finished ? null : r.session);
      setCardioOffer(r.offerCardio ?? null);
      setCardioDistancePending(r.cardioDistanceActivity ?? null);
      const completed = [...next, { role: "agent" as const, text: r.reply }];
      setMessages(completed);
      persistConversation(completed, r.state, r.session?.id ?? null);
      if (r.finished) onFinished?.();
    } catch {
      const failed = [...next, { role: "agent" as const, text: "No pude conectarme. Revisá tu conexión y probá de nuevo." }];
      setMessages(failed);
      persistConversation(failed, state, session?.id ?? null);
    } finally { setBusy(false); }
  }

  function persistConversation(nextMessages: ChatMessage[], nextState: ChatState, sessionId: string | null) {
    if (!storeKey.current) return;
    try {
      const saved: SavedConversation = { messages: nextMessages.slice(-80), state: nextState, date: boot.brief.date, sessionId };
      window.localStorage.setItem(storeKey.current, JSON.stringify(saved));
    } catch { /* El historial remoto se integrará con el contrato de conversación de Supabase. */ }
  }
  // Botón del micrófono: mantener apretado graba, soltar envía. Deslizar afuera cancela.
  const hold = useRef<{ stop: (cancel?: boolean) => void; at: number } | null>(null);
  const [holdHint, setHoldHint] = useState("");
  function holdStart(e: React.PointerEvent<HTMLButtonElement>) {
    e.preventDefault();
    if (hold.current) return;
    if (!speechSupported()) { setMessages((m) => [...m, { role: "agent", text: "Este navegador no permite dictar. Escribime o probá con Chrome." }]); return; }
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* no hace falta */ }
    setHoldHint(""); setListening(true);
    const stopRec = listenHold((t) => { setListening(false); void send(t); }, (err) => { setListening(false); setHoldHint(err); });
    hold.current = { stop: stopRec, at: Date.now() };
  }
  function holdEnd(cancel: boolean) {
    const h = hold.current; if (!h) return;
    hold.current = null;
    const quick = Date.now() - h.at < 400;
    h.stop(cancel || quick);
    setListening(false);
    if (quick && !cancel) setHoldHint("Mantené apretado para grabar y soltá para enviar.");
    else if (cancel) setHoldHint("Grabación cancelada.");
  }

  function tellExistingRoutine() {
    void send("Ya tengo una rutina");
  }

  async function answerCardioOffer(accept: boolean) {
    const activity = cardioOffer;
    if (!activity || busy) return;
    setCardioOffer(null);
    if (!accept) {
      const next: ChatMessage[] = [...messages, { role: "user", text: "Ahora no" }, { role: "agent", text: "Dale, no lo agrego. Si cambiás de idea, me decís." }];
      setMessages(next); persistConversation(next, state, session?.id ?? null); return;
    }
    setBusy(true);
    try {
      const modes = boot.prefs.profile.trainingModes ?? ["weights"];
      if (!modes.includes("cardio")) await saveProfile({ trainingModes: [...modes, "cardio"] });
      const next: ChatMessage[] = [...messages, { role: "user", text: "Sí, sumá cardio a mi perfil" }, { role: "agent", text: `Listo, ya sumé cardio a tu perfil. ¿Cuántos kilómetros pensás hacer de ${activity.toLowerCase()}?` }];
      setCardioDistancePending(activity); setMessages(next); persistConversation(next, state, session?.id ?? null); onSession(session);
    } catch {
      const next: ChatMessage[] = [...messages, { role: "agent", text: "No pude guardar esa preferencia. Probá de nuevo desde tu perfil." }];
      setMessages(next); persistConversation(next, state, session?.id ?? null);
    } finally { setBusy(false); }
  }

  const ideas = session
    ? ["¿Cuánto peso uso?", "La máquina está ocupada", "Quiero cambiar la rutina"]
    : [];

  return (
    <div className={`${css.wrap} ${conversationScope ? css.floating : ""}`}>
      {!conversationScope && <h1 className={css.head}>Tu coach</h1>}
      {!conversationScope && current && onStartTraining && !onViewRoutine && <div className={css.progress}><b>{current.exercise.name}</b><span>{current.sets.length}/{current.targetSets} series, {current.targetReps} × {String(current.targetWeightKg).replace(".", ",")} kg</span></div>}
      <div className={css.scroll} aria-live="polite">
        {!chatReady && <p className={css.restoreNote}>Recuperando lo último que hablaste…</p>}
      {messages.length === 0 && chatReady && !session && <>
          <div className={css.hello}>
            <h2>¿Ya tenés una rutina?</h2>
            <p>Podés contársela al coach o pedirle que te arme una con tus objetivos y tus datos.</p>
          </div>
          <button className={css.ask} disabled={busy} onClick={tellExistingRoutine}><span><strong>Ya tengo una rutina</strong><small>Contale qué vas a hacer hoy</small></span><b aria-hidden="true">→</b></button>
          <button className={`${css.ask} ${css.buildOption}`} disabled={busy} onClick={() => send(buildRoutineText)}><span><strong>Quiero que me la arme</strong><small>Usamos tus objetivos y tus datos</small></span><b aria-hidden="true">→</b></button>
        </>}
        {messages.length === 0 && chatReady && session && <>
          <div className={css.hello}>
            <h2>{brief.isRestDay ? "¿Qué hacemos hoy?" : `Hoy toca ${brief.title.toLowerCase()}`}</h2>
            <p>{brief.isRestDay ? "Tu rutina está lista para empezar." : brief.headline}</p>
          </div>
          <p className={css.label}>O preguntame</p>
          {ideas.map((q) => <button key={q} className={css.ask} onClick={() => send(q)}>{q}<span aria-hidden>→</span></button>)}
        </>}
        {messages.map((m, i) => <div key={i} className={`${css.msg} ${m.role === "user" ? css.user : css.agent}`}>{m.text}</div>)}
        {cardioOffer && <div className={css.actionCard} role="group" aria-label="Sumar cardio al perfil"><strong>¿Querés sumar cardio a tu perfil?</strong><div><button disabled={busy} onClick={() => void answerCardioOffer(true)}>Sí, sumar</button><button disabled={busy} onClick={() => void answerCardioOffer(false)}>Ahora no</button></div></div>}
        {manualEntryKind && !busy && <button className={css.ask} type="button" onClick={() => { setManualEntry(manualEntryKind); setText(""); requestAnimationFrame(() => input.current?.focus()); }}>
          <span><strong>Ingresar {manualEntryKind === "weight" ? "el peso" : "las repeticiones"} manualmente</strong><small>Te abro el campo para escribir solo ese dato</small></span><b aria-hidden="true">→</b>
        </button>}
        {busy && <div className={`${css.msg} ${css.agent}`}>Pensando…</div>}
        {!conversationScope && session && (onViewRoutine || onStartTraining) && <button className={css.viewRoutine} onClick={onViewRoutine ?? onStartTraining}>
          <span>{onViewRoutine ? "Ver rutina" : session.exercises.some((exercise) => exercise.sets.length) ? "Seguir entrenamiento" : "Empezar entrenamiento"}</span><b aria-hidden="true">→</b>
        </button>}
        <div ref={end} />
      </div>
      {messages.length > 0 && session && <div className={css.chips}>
        {["Máquina ocupada", "¿Cuánto peso uso?", "Deshacer", "Terminé"].map((q) => <button key={q} disabled={busy} onClick={() => send(q)}>{q}</button>)}
      </div>}
      {(listening || holdHint) && <p className={`${css.holdHint} ${listening ? css.holdLive : ""}`} role="status">{listening ? "Grabando… soltá para enviar" : holdHint}</p>}
      <form className={css.bar} onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <input ref={input} aria-label={manualEntry ? manualEntry === "weight" ? "Ingresar peso" : "Ingresar repeticiones" : "Mensaje para el coach"} inputMode={manualEntry ? "decimal" : undefined} placeholder={manualEntry ? manualEntry === "weight" ? "Peso en kg, por ejemplo 40" : "Repeticiones, por ejemplo 8" : session ? "Contame qué hiciste" : "¿Qué querés entrenar hoy?"} value={text} disabled={!chatReady} onChange={(e) => setText(e.target.value)} />
        {text.trim() || boot.prefs.visible.voice === false
          ? <button className={css.round} disabled={!chatReady || busy || !text.trim()} aria-label="Enviar"><svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6" /></svg></button>
          : <button type="button" className={`${css.round} ${css.hold} ${listening ? css.on : ""}`} disabled={!chatReady || busy}
              onPointerDown={holdStart} onPointerUp={() => holdEnd(false)} onPointerCancel={() => holdEnd(true)}
              onPointerLeave={(e) => { if (e.buttons) holdEnd(true); }} onContextMenu={(e) => e.preventDefault()}
              onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); holdStart(e as unknown as React.PointerEvent<HTMLButtonElement>); } }}
              onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") holdEnd(false); }}
              aria-label={listening ? "Grabando: soltá para enviar" : "Mantené apretado para hablar"}><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg></button>}
      </form>
    </div>
  );
}
