"use client";

import { dayStats } from "@/lib/effort";
import { useEffect, useState } from "react";
import { countedExercises, isOpenSession } from "@/lib/adaptive";
import { dayMuscles } from "@/lib/agent";
import { getFoodDiary } from "@/lib/food";
import { acceptProposal, dismissProposal, getProposal } from "@/lib/proposals";
import type { AgentBoot, CoachProposal, Session } from "@/types/gym";
import type { AppPage, Features } from "./AppShell";
import GymCard from "./GymCard";
import css from "./Structure.module.css";
import route from "./Route.module.css";
import type { RouteKind } from "@/lib/route";

const shortDate = (date: string) => new Intl.DateTimeFormat("es-AR", { weekday: "short", day: "numeric", timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(`${date}T12:00:00-03:00`));
const fmt = (n: number) => new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(n);

type Props = {
  boot: AgentBoot;
  session: Session | null;
  name: string | null;
  features: Features;
  busy: boolean;
  onLoadRoutine: () => void;
  onTrain: () => void;
  onNavigate: (page: AppPage) => void;
  onRide: (kind: RouteKind) => void;
  /** Cuántas propuestas de peso o repeticiones hay para hoy. */
  proposals: number;
  onProposals: () => void;
};

/** Pantalla principal: saludo, semana, lo de hoy con un solo botón, últimos entrenamientos y comida. */
export default function HomeScreen({ boot, session, name, features, busy, onLoadRoutine, onTrain, onNavigate, onRide, proposals, onProposals }: Props) {
  const [proposal, setProposal] = useState<CoachProposal | null>(null);
  const [proposalDone, setProposalDone] = useState("");
  const [deciding, setDeciding] = useState(false);
  useEffect(() => { getProposal().then(setProposal).catch(() => setProposal(null)); }, []);
  async function decide(yes: boolean) {
    if (!proposal) return;
    setDeciding(true);
    try {
      if (yes) setProposalDone(await acceptProposal(proposal));
      else { await dismissProposal(proposal.id); setProposal(null); }
    } catch { setProposalDone("No se pudo guardar. Probá de nuevo."); } finally { setDeciding(false); }
  }
  const [food, setFood] = useState<{ kcal: number; protein: number; meals: number } | null>(null);
  useEffect(() => {
    if (!features.food) return;
    let alive = true;
    getFoodDiary().then((entries) => {
      if (alive) setFood({ kcal: entries.reduce((t, e) => t + e.nutrients.caloriesKcal, 0), protein: entries.reduce((t, e) => t + e.nutrients.proteinG, 0), meals: entries.length });
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [features.food]);

  const open = isOpenSession(session), counted = countedExercises(session);
  const done = counted.reduce((t, e) => t + e.sets.length, 0);
  const total = open ? 0 : counted.reduce((t, e) => t + (e.stoppedEarly ? e.sets.length : Math.max(e.targetSets, e.sets.length)), 0);
  const hasPlan = Object.values(boot.prefs.plan).some(Boolean)
    || Object.values(boot.prefs.trainingExtras).some((items) => Boolean(items?.length))
    || Object.values(boot.prefs.trainingExtraItems).some((items) => Boolean(items?.length));
  const today = boot.doneToday ? { kicker: "HOY", title: "Ya entrenaste.", copy: "Buen laburo. Mañana seguimos.", action: null }
    : !session && !hasPlan ? { kicker: "PRIMER PASO", title: "Todavía no cargaste una rutina.", copy: "Hablá con el coach: la van armando mientras entrenás o te la prepara él.", action: { label: "Armar mi rutina", run: onLoadRoutine } }
    : boot.brief.isRestDay && !session ? { kicker: "HOY", title: "Hoy descansás.", copy: "Recuperar también es entrenar.", action: { label: "Ver mi rutina", run: () => onNavigate("routine") } }
    : session ? { kicker: "HOY TOCA", title: session.title, copy: open ? done ? `Llevás ${done} ${done === 1 ? "serie" : "series"}. Seguí contándole al coach qué hacés.` : "Decile al coach con qué ejercicio arrancás." : done ? `Llevás ${done} de ${total} series.` : boot.brief.headline, action: { label: done ? "Seguir entrenando" : "Empezar entrenamiento", run: onTrain } }
    : { kicker: "PLAN DE HOY", title: boot.brief.title, copy: "Confirmá con el coach si vas a entrenar y arrancamos desde ahí.", action: { label: busy ? "Cargando…" : "Hablar con el coach", run: () => onNavigate("coach") } };
  if (!boot.doneToday && !session && !boot.prefs.profile.trainingModes?.includes("weights")) {
    today.kicker = "TU ENTRENAMIENTO";
    today.title = "Elegí cómo querés moverte.";
    today.copy = "Calistenia o cardio, según lo que elegiste.";
    today.action = { label: "Armar una actividad", run: () => onNavigate("coach") };
  }

  return <section className={css.home}>
    <div className={css.greeting} data-tour="home">
      <p>{name?.trim() ? `Hola, ${name.trim()}.` : "Hola."}</p>
      <h1>¿Qué hacemos hoy?</h1>
    </div>

    <button className={css.week} onClick={() => features.calendar && onNavigate("calendar")} data-tour="week" aria-label="Tu semana. Abrir calendario">
      {boot.week.map((d) => <span key={d.date} className={`${css.weekDay} ${d.isToday ? css.weekToday : ""} ${d.done ? css.weekDone : ""} ${!d.plannedTitle && !d.done ? css.weekRest : ""}`} title={d.done ? "Entrenado" : d.plannedTitle ?? "Descanso"}>
        <small>{d.label}</small><strong>{d.day}</strong><i aria-hidden="true">{d.done ? "✓" : ""}</i>
      </span>)}
    </button>

    <article className={`today-proposal ${css.todayCard}`}>
      <p className="day-label">{today.kicker}</p>
      <h2>{today.title}</h2>
      <p className="brief-headline">{today.copy}</p>
      {session && !boot.doneToday && total > 0 && <div className={css.progress} aria-label={`${done} de ${total} series`}><span style={{ width: `${(done / total) * 100}%` }} /></div>}
      {today.action && <button className="button button-primary full-button" onClick={today.action.run} disabled={busy}>{today.action.label} <span aria-hidden="true">→</span></button>}
      {today.kicker === "PRIMER PASO" && <button className={css.bringPlan} onClick={() => onNavigate("routine")}>Ya tengo una en Training Center</button>}
    </article>

    {proposals > 0 && <button className={`${css.block} ${css.routineLink}`} onClick={onProposals}>
      <div><h3>{proposals === 1 ? "Una propuesta para hoy" : `${proposals} propuestas para hoy`}</h3><p>Dónde podés subir un poco, según lo que venís haciendo.</p></div><span aria-hidden="true">›</span>
    </button>}

    <section className={`${css.block} ${route.go}`} aria-label="Salir con mapa">
      <div><h3>Salir con mapa</h3><p>Recorrido, km y velocidad en vivo.</p></div>
      <div><button onClick={() => onRide("run")}>Correr</button><button onClick={() => onRide("bike")}>Bici</button></div>
    </section>

    <GymCard onStaff={() => onNavigate("gym")} onBook={() => onNavigate("classes")} />

    {proposal && <section className={`${css.block} ${css.proposal}`} aria-label="Sugerencia del coach">
      <small>TU COACH SUGIERE</small>
      <p>{proposal.message}</p>
      {proposalDone
        ? <strong className={css.proposalDone}>{proposalDone}</strong>
        : <div className={css.proposalActions}>
            <button className="button button-secondary" disabled={deciding} onClick={() => void decide(false)}>Ahora no</button>
            <button className="button button-primary" disabled={deciding} onClick={() => void decide(true)}>Dale</button>
          </div>}
    </section>}

    <button className={`${css.block} ${css.routineLink}`} onClick={() => onNavigate("routine")}>
      <div><h3>Mi rutina</h3><p>Qué hacés cada día, series y repeticiones.</p></div><span aria-hidden="true">›</span>
    </button>

    {boot.recent.length > 0 && <section className={css.block}>
      <div className={css.blockHead}><h3>Últimos entrenamientos</h3>{features.history && <button onClick={() => onNavigate("history")}>Ver todo</button>}</div>
      {boot.recent.map((h) => <div className={css.recentRow} key={h.date}>
        <span className={css.recentDate}>{shortDate(h.date)}</span>
        <div><strong>{h.title}</strong><span className={css.chips}>{dayMuscles(h).map((m) => <em key={m}>{m}</em>)}</span></div>
        <small>{h.cardioSets === h.sets ? dayStats(h).at(-1) : dayStats(h)[0]}</small>
      </div>)}
    </section>}

    {features.food && food && <button className={`${css.block} ${css.foodRow}`} onClick={() => onNavigate("food")}>
      <div><h3>Comida de hoy</h3><p>{food.meals ? `${food.meals} ${food.meals === 1 ? "comida" : "comidas"} · ${fmt(food.protein)} g de proteína` : "Todavía no anotaste nada."}</p></div>
      <strong>{fmt(food.kcal)}<small> kcal</small></strong>
    </button>}
  </section>;
}
