"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { sendToCoach } from "@/lib/chat";
import { currentSessionExercise } from "@/lib/adaptive";
import { ensureAuth } from "@/lib/gym";
import { listen, listenHold, speechSupported, wordsToDigits } from "@/lib/voice";
import { EMPTY_CHAT } from "@/types/gym";
import type { AgentBoot, ChatMessage, ChatState, Session } from "@/types/gym";
import css from "./CoachChat.module.css";
import CardioTracker from "./CardioTracker";
import type { CardioPoint } from "@/types/gym";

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
  initialMessage?: { id: number; text: string };
  onInitialMessageConsumed?: () => void;
  onClose?: () => void;
};

/** Pantalla "Coach": inicio con sugerencias y chat. Ocupa el alto del contenedor. */
export default function CoachChat({ boot, session, onSession, onStartTraining, onViewRoutine, onFinished, onRestTimer, conversationScope, initialMessage, onInitialMessageConsumed, onClose }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [state, setState] = useState<ChatState>(EMPTY_CHAT);
  const [chatReady, setChatReady] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState(false);
  const turnVersion = useRef(0);
  const [listening, setListening] = useState(false);
  const [holding, setHolding] = useState(false);
  const [cancelingVoice, setCancelingVoice] = useState(false);
  const [setupSelection, setSetupSelection] = useState<Array<"full" | "push" | "pull" | "legs">>([]);
  const [extraSelection, setExtraSelection] = useState<Array<"cardio" | "calisthenics">>([]);
  const stop = useRef<(() => void) | null>(null);
  const hold = useRef<{ stop: (cancel?: boolean) => void; at: number; x: number; y: number; cancel: boolean } | null>(null);
  const [holdHint, setHoldHint] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const storeKey = useRef<string | null>(null);
  const initialPrompted = useRef(false);
  const initialContext = useRef({ date: boot.brief.date, sessionId: session?.id ?? null });
  useEffect(() => { if (messages.length && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [messages, busy, state.asking]);
  useEffect(() => { if (state.asking === "setup_extras") setExtraSelection([]); }, [state.asking]);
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
            const hasResumableState = saved.state?.pending !== undefined || saved.state?.asking !== undefined || saved.state?.routineSetup !== undefined;
            if (saved.date === initialContext.current.date && saved.sessionId === initialContext.current.sessionId && hasResumableState && !cancelled) {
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

  useEffect(() => {
    if (!chatReady || initialPrompted.current || messages.length || state.asking || session) return;
    initialPrompted.current = true;
    const hasWeeklyPlan = Object.values(boot.prefs.plan).some(Boolean) || Object.values(boot.prefs.activityHabits).some(Boolean);
    if (!hasWeeklyPlan) return;
    const plannedToday = Boolean(boot.brief.templateKey || boot.brief.activity);
    const text = plannedToday ? `Hoy tenías ${boot.brief.title.toLowerCase()} en tu plan. ¿Vas a entrenar hoy?` : "Hoy te tocaba descansar. ¿Vas al gimnasio igual?";
    setMessages([{ role: "agent", text }]);
    setState({ ...EMPTY_CHAT, asking: "gym_today" });
  }, [boot.brief.activity, boot.brief.templateKey, boot.brief.title, chatReady, messages.length, session, state.asking]);

  const current = currentSessionExercise(session);
  const { brief } = boot;
  const buildRoutineText = "Quiero que me armes mi rutina.";

  function persistConversation(nextMessages: ChatMessage[], nextState: ChatState, sessionId: string | null) {
    if (!storeKey.current) return;
    try {
      const saved: SavedConversation = { messages: nextMessages.slice(-80), state: nextState, date: boot.brief.date, sessionId };
      window.localStorage.setItem(storeKey.current, JSON.stringify(saved));
    } catch { /* El chat sigue disponible si el dispositivo no permite guardarlo. */ }
  }

  async function send(raw: string, trackedRoute?: CardioPoint[]) {
    const value = raw.trim();
    if (!value || !chatReady) return;
    if (value.toLowerCase() === "/reset") {
      turnVersion.current += 1;
      hold.current?.stop(true);
      hold.current = null;
      stop.current?.();
      setListening(false);
      setHoldHint("");
      setMessages([]);
      setState(EMPTY_CHAT);
      setText("");
      setBusy(false);
      setResetNotice(true);
      persistConversation([], EMPTY_CHAT, session?.id ?? null);
      return;
    }
    if (busy) return;
    const version = ++turnVersion.current;
    setResetNotice(false);
    const normalized = value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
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
      const r = await sendToCoach(next, state, { session, brief, currentExerciseId: current?.id, trackedRoute });
      if (version !== turnVersion.current) return;
      setState(r.state); onSession(r.finished ? null : r.session);
      const completed = [...next, { role: "agent" as const, text: r.reply }];
      setMessages(completed);
      persistConversation(completed, r.state, r.session?.id ?? null);
      if (r.finished) onFinished?.();
    } catch {
      if (version !== turnVersion.current) return;
      const failed = [...next, { role: "agent" as const, text: "No pude conectarme. Revisá tu conexión y probá de nuevo." }];
      setMessages(failed);
      persistConversation(failed, state, session?.id ?? null);
    } finally { if (version === turnVersion.current) setBusy(false); }
  }

  const consumeInitial = useEffectEvent((value: string) => {
    void send(value);
    onInitialMessageConsumed?.();
  });
  const consumedInitial = useRef<number | null>(null);
  useEffect(() => {
    if (!chatReady || !initialMessage || consumedInitial.current === initialMessage.id) return;
    const timer = window.setTimeout(() => {
      consumedInitial.current = initialMessage.id;
      consumeInitial(initialMessage.text);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [chatReady, initialMessage]);

  function mic(mode: "routine" | "chat" = "chat") {
    if (listening) { stop.current?.(); return; }
    if (!speechSupported()) { setMessages((m) => [...m, { role: "agent", text: "Este navegador no permite dictar. Escribime o probá con Chrome." }]); return; }
    setListening(true);
    const voiceVersion = turnVersion.current;
    stop.current = listen((t) => {
      if (voiceVersion === turnVersion.current) void send(mode === "routine" ? `Tengo una rutina para hoy. Quiero que la cargues: ${t}` : t);
    }, () => setListening(false));
  }

  // Botón del micrófono: mantener apretado graba, soltar envía. Deslizar afuera cancela.
  function holdStart(e: React.PointerEvent<HTMLButtonElement>) {
    e.preventDefault();
    if (hold.current) return;
    if (!speechSupported()) { setMessages((m) => [...m, { role: "agent", text: "Este navegador no permite dictar. Escribime o probá con Chrome." }]); return; }
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* no hace falta */ }
    setHoldHint(""); setListening(true);
    setHolding(true); setCancelingVoice(false);
    const stopRec = listenHold((t) => { setListening(false); setHolding(false); void send(t); }, (err) => { setListening(false); setHolding(false); setHoldHint(err); });
    hold.current = { stop: stopRec, at: Date.now(), x: e.clientX, y: e.clientY, cancel: false };
  }
  function holdEnd(cancel: boolean) {
    const h = hold.current; if (!h) return;
    hold.current = null;
    const quick = Date.now() - h.at < 400;
    h.stop(cancel || quick);
    setListening(false);
    setHolding(false); setCancelingVoice(false);
    if (quick && !cancel) setHoldHint("Mantené apretado para grabar y soltá para enviar.");
    else if (cancel) setHoldHint("Grabación cancelada.");
  }

  function holdMove(e: React.PointerEvent<HTMLButtonElement>) {
    const h = hold.current;
    if (!h) return;
    const cancel = e.clientX < h.x - 68 || e.clientY < h.y - 82;
    if (cancel && !h.cancel) { h.cancel = true; setCancelingVoice(true); setHoldHint("Soltá para cancelar"); }
  }

  function tellExistingRoutine() {
    if (boot.prefs.visible.voice && speechSupported()) {
      void send("Tengo una rutina y quiero contártela por voz.");
      return;
    }
    setText("Tengo una rutina y quiero contártela: ");
    requestAnimationFrame(() => input.current?.focus());
  }

  const ideas = session
    ? ["¿Cuánto peso uso?", "La máquina está ocupada", "Quiero cambiar la rutina"]
    : [];

  return (
    <div className={`${css.wrap} ${onClose ? css.embedded : ""}`}>
      {onClose ? <header className={css.embeddedHeader}>
        <div>{current && <p>{current.exercise.name} · {current.sets.length}/{current.targetSets || "?"} series</p>}</div>
        <button type="button" onClick={onClose} aria-label="Cerrar coach">×</button>
      </header> : null}
      {!onClose && current && onStartTraining && !onViewRoutine && <div className={css.progress}><b>{current.exercise.name}</b><span>{current.sets.length}/{current.targetSets || "?"} series, {current.targetReps} × {String(current.targetWeightKg).replace(".", ",")} kg</span></div>}
      <div ref={scroll} className={css.scroll} aria-live="polite">
        {resetNotice && <p className={css.restoreNote} role="status">Chat reiniciado. Tus rutinas y registros siguen guardados.</p>}
        {!chatReady && <p className={css.restoreNote}>Recuperando lo último que hablaste…</p>}
        {messages.length === 0 && chatReady && !session && <>
          <div className={css.hello}>
            <h2>¿Ya tenés una rutina?</h2>
            <p>Podés contársela al coach o pedirle que te arme una con tus objetivos y tus datos.</p>
          </div>
          {boot.prefs.visible.voice && speechSupported()
            ? <button className={css.ask} disabled={busy} onClick={() => mic("routine")}><span><strong>Ya tengo una rutina</strong><small>Dictale qué hacés hoy y la guardamos</small></span><b aria-hidden="true">🎙</b></button>
            : <button className={css.ask} disabled={busy} onClick={tellExistingRoutine}><span><strong>Ya tengo una rutina</strong><small>Contale qué hacés hoy y la guardamos</small></span><b aria-hidden="true">→</b></button>}
          <button className={`${css.ask} ${css.buildOption}`} disabled={busy} onClick={() => send(buildRoutineText)}><span><strong>Ayudame a armar mi rutina</strong><small>Te hago unas preguntas cortas</small></span><b aria-hidden="true">→</b></button>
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
        {state.asking === "bike_variant" && <div className={css.chips}>
          <button disabled={busy} onClick={() => void send("Al aire libre")}>Al aire libre</button>
          <button disabled={busy} onClick={() => void send("Fija")}>Fija</button>
        </div>}
        {state.asking === "setup_gym" && <div className={css.chips}>
          <button disabled={busy} onClick={() => void send("Sí")}>Sí</button>
          <button disabled={busy} onClick={() => void send("No")}>No</button>
        </div>}
        {state.asking === "setup_extras" && <div className={css.setupOptions}>
          {([ ["cardio", "Cardio", "Correr o bicicleta"], ["calisthenics", "Calistenia", "Ejercicios con tu peso"] ] as const).map(([key, title, detail]) => {
            const selected = extraSelection.includes(key);
            return <button key={key} type="button" aria-pressed={selected} className={selected ? css.setupSelected : ""} disabled={busy}
              onClick={() => setExtraSelection((items) => selected ? items.filter((item) => item !== key) : [...items, key])}>
              <span className={css.setupCheck}>{selected ? "✓" : ""}</span><span><strong>{title}</strong><small>{detail}</small></span>
            </button>;
          })}
          <button type="button" className={css.setupContinue} disabled={busy} onClick={() => void send(extraSelection.length ? extraSelection.join(" y ") : "Ninguno")}>Continuar</button>
        </div>}
        {state.asking === "setup_cardio_frequency" && <div className={css.chips}>
          <button disabled={busy} onClick={() => void send("1 día")}>1 día</button>
          <button disabled={busy} onClick={() => void send("2 días")}>2 días</button>
        </div>}
        {state.asking === "setup_cardio_choice" && <div className={css.chips}>
          <button disabled={busy} onClick={() => void send("Correr")}>Correr</button>
          <button disabled={busy} onClick={() => void send("Bicicleta")}>Bicicleta</button>
        </div>}
        {state.asking === "setup_schedule" && <div className={css.chips}>
          <button disabled={busy} onClick={() => void send("Sí, me sirve")}>Sí, me sirve</button>
          <button disabled={busy} onClick={() => void send("No, mantengo mis días")}>No, mantengo mis días</button>
        </div>}
        {state.asking === "gym_today" && <div className={css.chips}>
          <button disabled={busy} onClick={() => void send("Sí, voy")}>Sí, voy</button>
          <button disabled={busy} onClick={() => void send("No, hoy no")}>No, hoy no</button>
        </div>}
        {state.asking === "setup_split" && <div className={css.setupOptions}>
          {([
            ["full", "Full body", "Todo el cuerpo en cada entrenamiento"],
            ["push", "Pecho, hombros y tríceps", "Grupo muscular"],
            ["pull", "Espalda y bíceps", "Grupo muscular"],
            ["legs", "Piernas", "Grupo muscular"],
          ] as const).map(([key, title, detail]) => {
            const selected = setupSelection.includes(key);
            return <button key={key} type="button" aria-pressed={selected} className={selected ? css.setupSelected : ""} disabled={busy}
              onClick={() => setSetupSelection((items) => key === "full" ? selected ? [] : ["full"] : selected ? items.filter((item) => item !== key) : [...items.filter((item) => item !== "full"), key])}>
              <span className={css.setupCheck}>{selected ? "✓" : ""}</span><span><strong>{title}</strong><small>{detail}</small></span>
            </button>;
          })}
          <button type="button" className={css.setupContinue} disabled={busy || !setupSelection.length} onClick={() => {
            const labels: Record<"push" | "pull" | "legs", string> = { push: "pecho, hombros y tríceps", pull: "espalda y bíceps", legs: "piernas" };
            const message = setupSelection.includes("full") ? "Full body" : `Rutina dividida: ${setupSelection.map((group) => labels[group as "push" | "pull" | "legs"]).join(", ")}`;
            void send(message);
          }}>Continuar</button>
        </div>}
        {state.asking === "setup_extra_details" && <p className={css.setupHint}>Mantené apretado el micrófono para contármelo por audio, o escribilo acá.</p>}
        {state.asking === "setup_variety" && <div className={css.chips}>
          <button disabled={busy} onClick={() => void send("Prefiero repetir")}>Repetir estos ejercicios</button>
          <button disabled={busy} onClick={() => void send("Prefiero variar")}>Ir variando</button>
        </div>}
        {state.asking === "routine_ready" && <div className={css.routineActions}>
          {onViewRoutine && <button type="button" onClick={onViewRoutine}>Ver mi rutina</button>}
          {onStartTraining && <button type="button" onClick={onStartTraining}>Entrenar hoy</button>}
        </div>}
        {state.asking === "finish_confirm" && <div className={css.chips}>
          <button disabled={busy} onClick={() => void send("Seguir")}>Seguir entrenamiento</button>
          <button disabled={busy} onClick={() => void send("Cerrar igual")}>Cerrar igual</button>
        </div>}
        {state.asking === "cardio_tracking" && state.bikeDraft && <CardioTracker draft={state.bikeDraft} busy={busy}
          onFinish={(seconds, km, route) => {
            const duration = Math.floor(seconds / 3600) + " horas " + Math.floor(seconds % 3600 / 60) + " minutos " + seconds % 60 + " segundos";
            void send("Terminé bicicleta " + (state.bikeDraft?.variant === "outdoor" ? "libre" : "fija") + ", " + duration +
              (km ? ", " + km + " km" : ""), route);
          }} />}
        {state.asking === "switch_schedule" && <div className={css.chips} aria-label="Confirmar si terminaste el ejercicio actual">
          <button disabled={busy} onClick={() => void send("Sí, terminé")}>Sí, terminé</button>
          <button disabled={busy} onClick={() => void send("No, cambio")}>No, cambio</button>
        </div>}
        {state.asking === "switch_count" && <div className={css.chips} aria-label="Elegir cantidad de series">
          {["3", "4", "Otra cantidad"].map((choice) => <button key={choice} disabled={busy} onClick={() => void send(choice === "Otra cantidad" ? "Otra cantidad" : choice)}>{choice}</button>)}
        </div>}
        {state.asking === "exercise_variant" && <div className={css.chips} aria-label="Elegir implemento">
          <button disabled={busy} onClick={() => void send("Con barra")}>Barra</button>
          <button disabled={busy} onClick={() => void send("Con mancuernas")}>Mancuernas</button>
        </div>}
        {state.asking === "warmup_confirm" && <div className={css.chips} aria-label="Confirmar entrada en calor">
          <button disabled={busy} onClick={() => void send("Sí")}>Sí, hice</button>
          <button disabled={busy} onClick={() => void send("No")}>No, todavía no</button>
        </div>}
        {busy && <div className={`${css.msg} ${css.agent}`}>Pensando…</div>}
        {!onClose && session && (onViewRoutine || onStartTraining) && <button className={css.viewRoutine} onClick={onViewRoutine ?? onStartTraining}>
          <span>{onViewRoutine ? "Ver rutina" : session.exercises.some((exercise) => exercise.sets.length) ? "Seguir entrenamiento" : "Empezar entrenamiento"}</span><b aria-hidden="true">→</b>
        </button>}
      </div>
      {!onClose && messages.length > 0 && session && <div className={css.chips}>
        {["Máquina ocupada", "¿Cuánto peso uso?", "Deshacer", "Terminé"].map((q) => <button key={q} disabled={busy} onClick={() => send(q)}>{q}</button>)}
      </div>}
      {holding && listening && <div className={css.voiceOverlay} onPointerUp={() => holdEnd(cancelingVoice)} onPointerCancel={() => holdEnd(true)} role="status">
        <div><strong>{cancelingVoice ? "Soltá para cancelar" : "Grabando tu mensaje"}</strong><span className={css.voiceWave} aria-hidden="true">{Array.from({ length: 13 }, (_, i) => <i key={i} />)}</span><small>Deslizá hacia arriba o a la izquierda para cancelar</small><button className={css.voiceCancel} type="button" onClick={() => holdEnd(true)}>Cancelar grabación</button></div>
      </div>}
      {(listening || holdHint) && !holding && <p className={`${css.holdHint} ${listening ? css.holdLive : ""}`} role="status">{listening ? "Escuchando…" : holdHint}</p>}
      <form className={css.bar} onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <input ref={input} aria-label="Mensaje para el coach" placeholder={session ? "Contame qué hiciste" : "¿Qué querés entrenar hoy?"} value={text} disabled={!chatReady} onChange={(e) => setText(e.target.value)} />
        {text.trim() || boot.prefs.visible.voice === false
          ? <button className={css.round} disabled={!chatReady || (busy && text.trim().toLowerCase() !== "/reset") || !text.trim()} aria-label="Enviar"><svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6" /></svg></button>
          : <button type="button" className={`${css.round} ${css.hold} ${listening ? css.on : ""}`} disabled={!chatReady || busy}
              onPointerDown={holdStart} onPointerMove={holdMove} onPointerUp={() => holdEnd(Boolean(hold.current?.cancel))} onPointerCancel={() => holdEnd(true)}
              onContextMenu={(e) => e.preventDefault()}
              onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); holdStart(e as unknown as React.PointerEvent<HTMLButtonElement>); } }}
              onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") holdEnd(false); }}
              aria-label={listening ? "Grabando: soltá para enviar" : "Mantené apretado para hablar"}><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg></button>}
      </form>
    </div>
  );
}
