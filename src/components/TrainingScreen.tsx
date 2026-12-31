"use client";

import { effortLabel, effortUnit, isTimed } from "@/lib/effort";
import { useState } from "react";
import { BUILDING_TITLE, countedExercises, currentSessionExercise, isExerciseDone, isOpenSession, isStuckSession, shouldAskWarmup, WARMUP_QUESTION } from "@/lib/adaptive";
import { exerciseVideo } from "@/lib/exercise-videos";
import type { Feel, Session, SessionExercise } from "@/types/gym";
import { CoachIcon } from "./AppShell";
import ExerciseVideo from "./ExerciseVideo";
import { routeKindOf } from "@/lib/route";
import type { RouteKind } from "@/lib/route";
import routeCss from "./Route.module.css";
import css from "./TrainingScreen.module.css";
import DayLog from "./DayLog";
import { AlertsButton } from "./RestBar";
import { acceptedSet } from "@/lib/day-plan";

const num = (value: number) => new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(value);
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
const parse = (value: string) => Number(value.replace(",", "."));
/** Saltos que existen en el gimnasio: finos con poco peso, de 2,5 con discos. */
const weightStep = (weight: number) => weight < 10 ? 0.5 : weight < 20 ? 1 : 2.5;
const EQUIPMENT: Record<string, string> = { barbell: "barra", dumbbell: "mancuernas", machine: "máquina", cable: "polea", bodyweight: "peso corporal", bike: "bicicleta" };

export type Rest = { left: number; running: boolean; started: boolean };
type Props = {
  session: Session;
  rest: Rest;
  showTimer: boolean;
  showCoach: boolean;
  busy: boolean;
  error: string;
  tip: string;
  alertsOn: boolean;
  onBack: () => void;
  onCoach: () => void;
  onLog: (exercise: SessionExercise, reps: number, weightKg: number, distanceKm?: number) => void;
  onFeel: (feel: Feel) => void;
  /** Con datos la anota aparte (no es una serie); sin datos, arranca directo. */
  onWarmup: (exercise: SessionExercise, data: { reps: number; weightKg: number } | null) => void;
  onSwap: () => void;
  onPick: (exercise: SessionExercise) => void;
  onFinish: () => void;
  /** El entrenamiento quedó creado sin ejercicios: los vuelve a cargar. */
  onReload: () => void;
  onRest: (seconds: number, running: boolean) => void;
  onSkipRest: () => void;
  /** null si quedaron activados; si no, qué falta. */
  onEnableAlerts: () => Promise<string | null>;
  /** Correr y bici al aire libre se pueden medir con el mapa. */
  onRide: (kind: RouteKind) => void;
};

export default function TrainingScreen(p: Props) {
  const { session, rest } = p;
  const active = currentSessionExercise(session);
  const open = isOpenSession(session), stuck = isStuckSession(session);
  const counted = countedExercises(session);
  const doneCount = counted.filter((e) => open ? e.sets.length && e.id !== active?.id : isExerciseDone(e)).length;
  const sets = counted.reduce((n, e) => n + e.sets.length, 0);
  const goal = counted.reduce((n, e) => n + (e.stoppedEarly ? e.sets.length : Math.max(e.targetSets, e.sets.length)), 0);
  const [draft, setDraft] = useState<{ key: string; reps: string; weight: string } | null>(null);
  const [video, setVideo] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [warmingId, setWarmingId] = useState<string | null>(null);

  // Lo escrito a mano vale para esta serie. Si el coach cambia el objetivo o se anota una serie, se descarta.
  const askWarmup = shouldAskWarmup(session, active), warming = askWarmup && warmingId === active?.id;
  const key = active ? `${warming ? "calor:" : ""}${active.id}:${active.sets.length}:${active.targetReps}:${active.targetWeightKg}` : "";
  const proposed = active && !warming ? acceptedSet(active) : null;
  const entry = draft?.key === key ? draft : { key, reps: String(proposed?.reps ?? active?.targetReps ?? ""), weight: num(warming ? Math.round((active?.targetWeightKg ?? 0) / 5) * 2.5 : proposed?.weightKg ?? active?.targetWeightKg ?? 0) };
  const change = (patch: Partial<{ reps: string; weight: string }>) => setDraft({ ...entry, ...patch });

  const cardio = active?.exercise.modality === "cardio", timed = Boolean(active && isTimed(active.exercise));
  // Con lastre la última vez, el peso se puede tocar también en calistenia.
  const noLoad = cardio || (active?.exercise.modality === "calisthenics" && !active.targetWeightKg);
  const [distance, setDistance] = useState<{ key: string; km: string }>({ key: "", km: "" });
  const km = distance.key === key ? distance.km : "";
  const outdoor = routeKindOf(active?.exercise.name);
  const clip = active ? exerciseVideo(active.exercise.name) : null;
  const lastSet = session.exercises.flatMap((e) => e.sets).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const askFeel = p.showCoach && rest.started && Boolean(lastSet) && !lastSet?.feel;
  const reached = open && Boolean(active?.sets.length) && active!.targetSets > 0 && active!.sets.length >= active!.targetSets;
  const kicker = session.title === BUILDING_TITLE ? "ARMANDO TU RUTINA" : open ? "ENTRENAMIENTO LIBRE" : `EJERCICIO ${Math.min(doneCount + 1, counted.length)} DE ${counted.length}`;

  return <main className={`phone-app training-screen ${css.screen}`}>
    <header className={`app-header ${css.header}`}>
      <button className="header-back" onClick={p.onBack} aria-label="Volver al inicio">‹</button>
      <strong>{session.title}</strong>
      <span className="session-progress-count">{open ? `${sets} ${sets === 1 ? "serie" : "series"}` : `${sets}/${goal}`}</span>
    </header>
    {!open && <div className="session-progress-line"><span style={{ width: `${goal ? (sets / goal) * 100 : 0}%` }} /></div>}

    {active ? <section className={css.exercise}>
      <div className={css.top}><p className="section-kicker">{kicker}</p>
        <button className={css.quiet} onClick={p.onSwap} disabled={p.busy}>Máquina ocupada</button></div>
      <h1>{active.exercise.name}</h1>
      <p className={css.meta}>{[active.exercise.muscleGroup, EQUIPMENT[active.exercise.equipment ?? ""]].filter(Boolean).join(" · ")}
        {clip && <button className={css.watch} onClick={() => setVideo(true)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7z" /></svg>Ver cómo se hace</button>}</p>

      {askWarmup && !warming && <div className={css.warmup}><span>{WARMUP_QUESTION}</span><button disabled={p.busy} onClick={() => setWarmingId(active.id)}>Sí</button><button disabled={p.busy} onClick={() => p.onWarmup(active, null)}>No</button></div>}
      <div className={css.sets}><span>{warming ? <strong>Entrada en calor</strong> : cardio ? "Actividad" : <>Serie <b>{active.sets.length + 1}</b>{active.targetSets > 0 && !reached && ` de ${active.targetSets}`}</>}</span>
        {warming ? <small>No cuenta como serie</small> : active.previous && <small>La última vez: {noLoad || timed ? effortLabel(active.exercise, active.previous) : `${num(active.previous.weightKg)} kg × ${active.previous.reps}`}</small>}</div>
      {proposed?.raised && <p className={css.proposed}>Mejora de hoy: {cardio ? `hacerlo en ${proposed.reps} minutos` : proposed.weightKg !== undefined ? `esta serie con ${num(proposed.weightKg)} kg` : `llegar a ${proposed.reps}`}.</p>}
      {reached && <p className={css.proposed}>Completaste {active.sets.length === 1 ? "la serie" : `las ${active.sets.length} series`}. Sumá otra o decile al coach qué ejercicio sigue.</p>}
      {outdoor && <button className={routeCss.mapButton} disabled={p.busy} onClick={() => p.onRide(outdoor)}>Abrir el mapa</button>}
      <div className={css.entry}>
        {!noLoad && <Stepper label={active.exercise.modality === "calisthenics" ? "LASTRE (KG)" : "KILOS"} value={entry.weight} mode="decimal" onChange={(weight) => change({ weight })}
          onStep={(dir) => { const w = parse(entry.weight) || 0; change({ weight: num(Math.max(0, w + dir * weightStep(dir < 0 ? w - 0.01 : w))) }); }} />}
        <Stepper label={effortUnit(active.exercise).toUpperCase()} value={entry.reps} mode="numeric" onChange={(reps) => change({ reps })}
          onStep={(dir) => change({ reps: String(Math.max(1, (Number(entry.reps) || 0) + dir * (timed ? 5 : 1))) })} />
        {cardio && <Stepper label="KM (OPCIONAL)" value={km} mode="decimal" onChange={(value) => setDistance({ key, km: value })}
          onStep={(dir) => setDistance({ key, km: num(Math.max(0, (parse(km) || 0) + dir * 0.5)) })} />}
      </div>
    </section> : <section className={css.empty}>
      <p className="section-kicker">{open ? "ARMANDO TU RUTINA" : stuck ? "FALTA CARGARLA" : "RUTINA COMPLETA"}</p>
      <h1>{open ? sets ? "¿Qué ejercicio sigue?" : "¿Con qué ejercicio arrancás?" : stuck ? "No se cargaron los ejercicios." : "Hiciste todo lo de hoy."}</h1>
      <p>{open ? "Decíselo al coach. Lo que vayas haciendo queda guardado como tu rutina." : stuck ? "Tocá el botón y te los cargo." : "Podés cerrar el entrenamiento o decirle al coach si vas a sumar algo más."}</p>
    </section>}

    {p.error && <p className="inline-error" role="alert">{p.error}</p>}

    {p.showTimer && sets > 0 && !cardio && <section className={`${css.rest} ${rest.running ? css.resting : ""}`} aria-label="Descanso">
      <div className={css.restRow}>
        <div><small>{rest.running ? "DESCANSO" : rest.started && rest.left > 0 ? "EN PAUSA" : "PRÓXIMO DESCANSO"}</small>
          <strong role="timer">{clock(rest.started && rest.left > 0 ? rest.left : active?.restSeconds ?? 90)}</strong></div>
        {rest.running ? <><button aria-label="Pausar descanso" onClick={() => p.onRest(rest.left, false)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6v12M15 6v12" /></svg></button>
            <button className={css.skip} onClick={p.onSkipRest}>Saltear</button></>
          : <button className={css.play} aria-label={rest.left > 0 ? "Reanudar descanso" : "Empezar descanso"} onClick={() => p.onRest(rest.left > 0 ? rest.left : active?.restSeconds ?? 90, true)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 9 6-9 6z" /></svg></button>}
      </div>
      {askFeel ? <div className={css.ask}><span>¿Cómo salió?</span><button onClick={() => p.onFeel("easy")}>Fácil</button><button onClick={() => p.onFeel("ok")}>Justa</button><button onClick={() => p.onFeel("hard")}>Dura</button></div>
        : p.tip ? <p className={css.tip} role="status">{p.tip}</p> : null}
      {!p.alertsOn && <AlertsButton onEnable={p.onEnableAlerts} />}
    </section>}

    <div className={css.log}><DayLog session={session} /></div>
    {counted.length > 0 && <details className="remaining-exercises"><summary>{open ? "Cambiar de ejercicio" : "Ver rutina completa"}</summary>
      <div>{counted.map((e, i) => <button key={e.id} className={`${css.row} ${e.id === active?.id ? css.current : ""}`} disabled={p.busy || e.id === active?.id} onClick={() => p.onPick(e)}>
        <span>{isExerciseDone(e) || (open && e.sets.length > 0 && e.id !== active?.id) ? "✓" : i + 1}</span><strong>{e.exercise.name}</strong><small>{e.targetSets ? `${e.sets.length}/${Math.max(e.targetSets, e.sets.length)}` : `${e.sets.length} series`}</small></button>)}</div>
    </details>}
    {active && sets > 0 && (confirming
      ? <div className={css.finishAsk}><span>¿Cerramos el entrenamiento?</span><button onClick={() => setConfirming(false)}>Seguir</button><button onClick={p.onFinish} disabled={p.busy}>Cerrar</button></div>
      : <button className={css.finish} onClick={() => setConfirming(true)}>Terminar entrenamiento</button>)}

    <div className={css.dock}>
      {active && warming ? <button className="button button-primary" disabled={p.busy || !(Number(entry.reps) > 0) || !(noLoad || parse(entry.weight) >= 0)} onClick={() => p.onWarmup(active, { reps: Math.round(Number(entry.reps)), weightKg: noLoad ? 0 : parse(entry.weight) })}>{p.busy ? "Guardando…" : "Anotar entrada en calor"}</button>
        : active ? <button className="button button-primary" disabled={p.busy} onClick={() => p.onLog(active, Number(entry.reps), noLoad ? 0 : parse(entry.weight), cardio && parse(km) > 0 ? parse(km) : undefined)}>{p.busy ? "Guardando…" : cardio ? "Registrar actividad" : "Registrar serie"}</button>
        : open ? <button className="button button-primary" onClick={p.onCoach}>Hablar con el coach</button>
        : stuck ? <button className="button button-primary" disabled={p.busy} onClick={p.onReload}>{p.busy ? "Cargando…" : "Cargar ejercicios"}</button>
        : <button className="button button-primary" disabled={p.busy} onClick={p.onFinish}>Cerrar entrenamiento</button>}
      {p.showCoach && <button className={css.coach} onClick={p.onCoach} aria-label="Hablar con el coach"><CoachIcon /></button>}
    </div>
    {video && clip && active && <ExerciseVideo name={active.exercise.name} clip={clip} onClose={() => setVideo(false)} />}
  </main>;
}

function Stepper({ label, value, mode, onChange, onStep }: { label: string; value: string; mode: "decimal" | "numeric"; onChange: (value: string) => void; onStep: (direction: 1 | -1) => void }) {
  return <div className={css.stepper}><span>{label}</span><div>
    <button type="button" aria-label={`Bajar ${label.toLowerCase()}`} onClick={() => onStep(-1)}>−</button>
    <input inputMode={mode} aria-label={label.toLowerCase()} value={value} onFocus={(e) => e.target.select()} onChange={(e) => onChange(e.target.value)} />
    <button type="button" aria-label={`Subir ${label.toLowerCase()}`} onClick={() => onStep(1)}>+</button>
  </div></div>;
}
