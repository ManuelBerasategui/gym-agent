"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { sendToCoach } from "@/lib/chat";
import { currentSessionExercise } from "@/lib/adaptive";
import { ensureAuth } from "@/lib/gym";
import { LockHint, useVoiceNote, VoiceBubble, VoiceStrip } from "./VoiceNote";
import { EMPTY_CHAT } from "@/types/gym";
import type { AgentBoot, ChatMessage, ChatState, Session } from "@/types/gym";
import css from "./CoachChat.module.css";
import { clearConversation, loadConversation, saveConversation } from "@/lib/chat-store";
import { restRequest } from "@/lib/workout-parse";
import DayLog from "./DayLog";
import { RestBar } from "./RestBar";
import CardioTracker from "./CardioTracker";
import { routeKindOf } from "@/lib/route";
import type { CardioPoint } from "@/types/gym";

type Props = {
  boot: AgentBoot;
  session: Session | null;
  onSession: (session: Session | null) => void; // refrescar la app cuando el coach cambia algo
  onStartTraining?: () => void;
  /** Dijo que sale a correr o en bici: se abre el mapa. */
  onRide?: () => void;
  onViewRoutine?: () => void;
  onFinished?: (reply: string) => void;
  /** Pone el descanso en la sesión que quedó; 0 lo corta. */
  onRestTimer?: (seconds: number, session: Session) => void;
  rest?: { left: number; running: boolean };
  alertsOn?: boolean;
  onEnableAlerts?: () => Promise<string | null>;
  initialMessage?: { id: number; text: string };
  onInitialMessageConsumed?: () => void;
  onClose?: () => void;
};

/** Pantalla "Coach": inicio con sugerencias y chat. Ocupa el alto del contenedor. */
export default function CoachChat({ boot, session, onSession, onStartTraining, onRide, onViewRoutine, onFinished, onRestTimer, rest, alertsOn = true, onEnableAlerts, initialMessage, onInitialMessageConsumed, onClose }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [state, setState] = useState<ChatState>(EMPTY_CHAT);
  const [chatReady, setChatReady] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState(false);
  const turnVersion = useRef(0);
  const [setupSelection, setSetupSelection] = useState<Array<"full" | "push" | "pull" | "legs">>([]);
  const [extraSelection, setExtraSelection] = useState<Array<"cardio" | "calisthenics">>([]);
  const scroll = useRef<HTMLDivElement>(null);
  const voice = useVoiceNote((spoken) => void send(spoken));
  const wrap = useRef<HTMLDivElement>(null);
  const embedded = Boolean(onClose);
  // Chat abierto sobre el entrenamiento: la pantalla de atrás queda quieta y el chat ocupa solo lo visible.
  // En iPhone, el teclado y la barra de Safari corren la página y dejaban el chat desplazado.
  useEffect(() => {
    const panel = wrap.current?.parentElement;
    if (!embedded || !panel) return;
    const body = document.body, top = window.scrollY, before = body.style.cssText, view = window.visualViewport;
    body.style.cssText = `${before};position:fixed;top:${-top}px;left:0;right:0;width:100%;overflow:hidden`;
    const fit = () => {
      const phone = window.matchMedia("(max-width:759px)").matches;
      panel.style.height = phone && view ? `${view.height}px` : "";
      panel.style.top = phone && view ? `${view.offsetTop}px` : "";
      panel.style.bottom = phone && view ? "auto" : "";
      if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
    };
    fit();
    view?.addEventListener("resize", fit); view?.addEventListener("scroll", fit);
    return () => {
      view?.removeEventListener("resize", fit); view?.removeEventListener("scroll", fit);
      body.style.cssText = before; window.scrollTo(0, top);
    };
  }, [embedded]);
  const input = useRef<HTMLInputElement>(null);
  const storeKey = useRef<string | null>(null);
  const initialPrompted = useRef(false);
  const today = useRef(boot.brief.date);
  useEffect(() => { if (messages.length && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [messages, busy, state.asking]);
  // Si aparecen botones o el teclado achica el chat, el último mensaje sigue a la vista.
  useEffect(() => {
    const box = scroll.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => { box.scrollTop = box.scrollHeight; });
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    void ensureAuth().then((userId) => {
      if (cancelled) return;
      const saved = loadConversation(userId, today.current);
      setMessages(saved.messages); setState(saved.state);
      storeKey.current = userId; setChatReady(true);
    }).catch(() => { if (!cancelled) setChatReady(true); });
    return () => { cancelled = true; };
  }, []);

  // El coach abre la charla: según el momento pregunta por la rutina, por el día o por el ejercicio.
  const opening = useEffectEvent((): { text: string; state: ChatState } => {
    const name = boot.prefs.profile.name?.trim().split(" ")[0], hi = name ? `Hola, ${name}. ` : "Hola. ";
    const active = currentSessionExercise(session);
    if (session) return active
      ? { text: `Estás con ${active.exercise.name}. Contame qué hiciste, cambiá de ejercicio o preguntame lo que quieras.`, state: EMPTY_CHAT }
      : { text: "¿Con qué ejercicio arrancás?", state: { ...EMPTY_CHAT, asking: "building_first" } };
    if (boot.doneToday) return { text: `${hi}Hoy ya entrenaste. ¿En qué te ayudo?`, state: EMPTY_CHAT };
    const hasPlan = Object.values(boot.prefs.plan).some(Boolean) || Object.values(boot.prefs.activityHabits).some(Boolean);
    if (!hasPlan) return { text: `${hi}¿Ya tenés una rutina o querés que te arme una?`, state: { ...EMPTY_CHAT, asking: "setup_start" } };
    return { text: boot.brief.templateKey || boot.brief.activity ? `${hi}Hoy toca ${boot.brief.title.toLowerCase()}. ¿Vas a entrenar?` : `${hi}Hoy te toca descanso. ¿Vas al gimnasio igual?`, state: { ...EMPTY_CHAT, asking: "gym_today" } };
  });
  useEffect(() => {
    if (!chatReady || initialPrompted.current || messages.length || initialMessage) return;
    initialPrompted.current = true;
    const first = opening();
    setMessages([{ role: "agent", text: first.text }]); setState(first.state);
  }, [chatReady, messages.length, initialMessage]);

  const current = currentSessionExercise(session);
  // "Voy a correr": después de contestar, el mapa se abre solo.
  const goingOut = Boolean(chatReady && !busy && !state.asking && current && !current.sets.length && routeKindOf(current.exercise.name));
  useEffect(() => { if (!goingOut || !onRide) return; const timer = window.setTimeout(onRide, 1200); return () => window.clearTimeout(timer); }, [goingOut, onRide]);
  const { brief } = boot;

  function persistConversation(nextMessages: ChatMessage[], nextState: ChatState) {
    if (storeKey.current) saveConversation(storeKey.current, { messages: nextMessages, state: nextState, date: boot.brief.date });
  }

  async function send(raw: string, trackedRoute?: CardioPoint[]) {
    const value = raw.trim();
    if (!value || !chatReady) return false;
    if (value.toLowerCase() === "/reset") {
      turnVersion.current += 1;
      voice.cancel();
      setMessages([]);
      setState(EMPTY_CHAT);
      setText("");
      setBusy(false);
      setResetNotice(true);
      initialPrompted.current = false;
      persistConversation([], EMPTY_CHAT);
      return true;
    }
    if (busy) return false;
    const version = ++turnVersion.current;
    setResetNotice(false);
    // El reloj lo maneja la app: la IA no lo puede poner y no tiene que decir que lo puso.
    const pause = onRestTimer && session ? restRequest(value) : null;
    const pauseSeconds = pause ? pause.seconds ?? (current?.restSeconds || 90) : 0;
    const clock = `${Math.floor(pauseSeconds / 60)}:${String(pauseSeconds % 60).padStart(2, "0")}`;
    if (pause && !pause.rest && session) {
      onRestTimer!(pauseSeconds, session);
      const next = [...messages, { role: "user" as const, text: value }, { role: "agent" as const, text: pauseSeconds ? `Dale, ${clock} de descanso. Ya está corriendo.` : "Listo, corté el descanso." }];
      setMessages(next); setText(""); persistConversation(next, state); return true;
    }
    const next: ChatMessage[] = [...messages, { role: "user", text: value }];
    setMessages(next); setText(""); setBusy(true);
    if (state.asking === "setup_extras") setExtraSelection([]);
    persistConversation(next, state);
    try {
      const r = await sendToCoach(pause ? [...messages, { role: "user", text: pause.rest }] : next, state, { session, brief, currentExerciseId: current?.id, trackedRoute });
      if (version !== turnVersion.current) return true;
      setState(r.state); onSession(r.finished ? null : r.session);
      if (pause && r.session && !r.finished) onRestTimer!(pauseSeconds, r.session);
      const completed = [...next, { role: "agent" as const, text: pause && !r.finished ? `${r.reply} Puse ${clock} de descanso.` : r.reply }];
      setMessages(completed);
      persistConversation(completed, r.state);
      if (r.finished) { clearConversation(); onFinished?.(r.reply); }
      return true;
    } catch {
      if (version !== turnVersion.current) return false;
      const failed = [...next, { role: "agent" as const, text: "No pude conectarme. Revisá tu conexión y probá de nuevo." }];
      setMessages(failed);
      persistConversation(failed, state);
      return false;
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

  const recording = voice.state.phase === "recording" || voice.state.phase === "locked", locked = voice.state.phase === "locked";
  const sendingVoice = voice.state.phase === "sending" || voice.state.phase === "failed";
  useEffect(() => { if (sendingVoice && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [sendingVoice]);

  return (
    <div ref={wrap} className={`${css.wrap} ${onClose ? css.embedded : ""}`}>
      {onClose ? <header className={css.embeddedHeader}>
        <div>{current && <p><strong>{current.exercise.name}</strong>{current.targetSets ? `${current.sets.length} de ${current.targetSets}` : current.sets.length} series</p>}</div>
        <DayLog session={session} />
        <button type="button" className={css.close} onClick={onClose} aria-label="Cerrar coach">×</button>
      </header> : session && <div className={css.logRow}><DayLog session={session} /></div>}
      {rest?.running && session && onRestTimer && onEnableAlerts && <RestBar left={rest.left} alertsOn={alertsOn} onSkip={() => onRestTimer(0, session)} onEnable={onEnableAlerts} />}
      <div ref={scroll} className={css.scroll} aria-live="polite">
        {resetNotice && <p className={css.restoreNote} role="status">Chat reiniciado. Tus rutinas y registros siguen guardados.</p>}
        {!chatReady && <p className={css.restoreNote}>Un segundo…</p>}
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
          onFinish={async (seconds, km, route) => {
            const duration = Math.floor(seconds / 3600) + " horas " + Math.floor(seconds % 3600 / 60) + " minutos " + seconds % 60 + " segundos";
            return send("Terminé bicicleta " + (state.bikeDraft?.variant === "outdoor" ? "libre" : "fija") + ", " + duration +
              (km ? ", " + km + " km" : ""), route);
          }} />}
        {state.asking === "setup_start" && <div className={css.chips}>
          <button disabled={busy} onClick={() => void send("Ya tengo una rutina")}>Ya tengo rutina</button>
          <button disabled={busy} onClick={() => void send("Armame una rutina")}>Armame una</button>
        </div>}
        {state.asking === "building_today" && <div className={css.chips}>
          <button disabled={busy} onClick={() => void send("Sí, bajo hoy")}>Sí, bajo hoy</button>
          <button disabled={busy} onClick={() => void send("Hoy no")}>Hoy no</button>
        </div>}
        {(state.asking === "plan_day" || (state.asking === "building_first" && state.dayDraft)) && <div className={css.chips}>
          {!state.dayDraft?.items.length && <button disabled={busy} onClick={() => void send("Armala vos")}>Armala vos</button>}
          {Boolean(state.dayDraft?.items.length) && <button disabled={busy} onClick={() => void send("Listo")}>Listo</button>}
        </div>}
        {state.asking === "grip_confirm" && <div className={css.chips} aria-label="Elegir agarre">
          <button disabled={busy} onClick={() => void send("Palmas hacia mí")}>Palmas hacia mí</button>
          <button disabled={busy} onClick={() => void send("Enfrentadas")}>Enfrentadas</button>
        </div>}
        {state.asking === "warmup_confirm" && <div className={css.chips} aria-label="Confirmar entrada en calor">
          <button disabled={busy} onClick={() => void send("Sí")}>Sí</button>
          <button disabled={busy} onClick={() => void send("No")}>No</button>
        </div>}
        {sendingVoice && <VoiceBubble state={voice.state} onRetry={voice.retry} onDiscard={voice.discard} />}
        {busy && <div className={`${css.msg} ${css.agent}`}>Pensando…</div>}
        {!onClose && session && onStartTraining && <button className={css.viewRoutine} onClick={onStartTraining}><span>Ir al entrenamiento</span><b aria-hidden="true">→</b></button>}
      </div>
      {session && !state.asking && <div className={css.chips}>
        {["Otra igual", "Máquina ocupada", "Deshacer", "Terminar entrenamiento"].map((q) => <button key={q} disabled={busy} onClick={() => send(q)}>{q}</button>)}
      </div>}
      {voice.state.phase === "idle" && voice.state.hint && <p className={css.holdHint} role="status">{voice.state.hint}</p>}
      <form className={css.bar} onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        {recording ? <VoiceStrip state={voice.state} strip={voice.strip} onCancel={voice.cancel} />
          : <input ref={input} aria-label="Mensaje para el coach" placeholder={session ? "Contame qué hiciste" : "Escribile al coach"} value={text} disabled={!chatReady} onChange={(e) => setText(e.target.value)} />}
        {!recording && (text.trim() || boot.prefs.visible.voice === false)
          ? <button className={css.round} disabled={!chatReady || (busy && text.trim().toLowerCase() !== "/reset") || !text.trim()} aria-label="Enviar"><svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6" /></svg></button>
          : locked ? <button type="button" className={css.round} onClick={voice.send} aria-label="Enviar audio"><svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6" /></svg></button>
          : <span className={css.micWrap}>
              {recording && <LockHint />}
              <button ref={voice.button} type="button" className={`${css.round} ${css.hold} ${recording ? css.on : ""}`} disabled={!chatReady || busy || sendingVoice}
                onPointerDown={(e) => { e.preventDefault(); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* no hace falta */ } voice.down(e.clientX, e.clientY); }}
                onPointerMove={(e) => voice.move(e.clientX, e.clientY)} onPointerUp={voice.up} onPointerCancel={voice.cancel}
                onContextMenu={(e) => e.preventDefault()}
                onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); voice.down(0, 0); } }}
                onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") voice.up(); }}
                aria-label={recording ? "Grabando: soltá para enviar" : "Mantené apretado para hablar"}><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg></button>
            </span>}
      </form>
    </div>
  );
}
