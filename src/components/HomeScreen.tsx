"use client";

import { useEffect, useState } from "react";
import { countedExercises, isOpenSession, isStuckSession } from "@/lib/adaptive";
import { getFoodDiary } from "@/lib/food";
import { itemsForDate } from "@/lib/plan";
import type { AgentBoot, Session } from "@/types/gym";
import type { AppPage, Features } from "./AppShell";
import GymCard from "./GymCard";
import css from "./Structure.module.css";

/** "Jueves 31": el día que es, en vez de una pregunta. */
const dayName = (date: string) => new Intl.DateTimeFormat("es-AR", { weekday: "long", timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(`${date}T12:00:00-03:00`)).replace(/^./, (c) => c.toUpperCase());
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
};

/** Pantalla principal: qué día es, qué toca con un solo botón, reservar, la rutina y la comida. Nada más. */
export default function HomeScreen({ boot, session, name, features, busy, onLoadRoutine, onTrain, onNavigate }: Props) {
  // Los ejercicios de hoy, para decirlos antes de empezar.
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    if (session || boot.doneToday) return;
    let alive = true;
    itemsForDate(boot.brief.date, boot.prefs).then((items) => { if (alive) setNames(items.map((i) => i.name)); }).catch(() => undefined);
    return () => { alive = false; };
  }, [boot, session]);
  const [food, setFood] = useState<{ kcal: number; protein: number; meals: number } | null>(null);
  useEffect(() => {
    if (!features.food) return;
    let alive = true;
    getFoodDiary().then((entries) => {
      if (alive) setFood({ kcal: entries.reduce((t, e) => t + e.nutrients.caloriesKcal, 0), protein: entries.reduce((t, e) => t + e.nutrients.proteinG, 0), meals: entries.length });
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [features.food]);

  const stuck = isStuckSession(session), open = isOpenSession(session), counted = countedExercises(session);
  const done = counted.reduce((t, e) => t + e.sets.length, 0);
  const total = open ? 0 : counted.reduce((t, e) => t + (e.stoppedEarly ? e.sets.length : Math.max(e.targetSets, e.sets.length)), 0);
  const hasPlan = Object.values(boot.prefs.plan).some(Boolean)
    || Object.values(boot.prefs.trainingExtras).some((items) => Boolean(items?.length))
    || Object.values(boot.prefs.trainingExtraItems).some((items) => Boolean(items?.length));
  const today = boot.doneToday ? { kicker: "HOY", title: "Ya entrenaste.", copy: "Buen laburo. Mañana seguimos.", action: null }
    : !session && !hasPlan ? { kicker: "PRIMER PASO", title: "Todavía no cargaste una rutina.", copy: "Hablá con el coach: la van armando mientras entrenás o te la prepara él.", action: { label: "Armar mi rutina", run: onLoadRoutine } }
    : boot.brief.isRestDay && !session ? { kicker: "HOY", title: "Hoy descansás.", copy: "Recuperar también es entrenar.", action: { label: "Ver mi rutina", run: () => onNavigate("routine") } }
    : stuck ? { kicker: "HOY TOCA", title: session!.title, copy: "", action: { label: busy ? "Cargando…" : "Empezar entrenamiento", run: onLoadRoutine } }
    : session ? { kicker: "HOY TOCA", title: session.title, copy: open ? done ? `Llevás ${done} ${done === 1 ? "serie" : "series"}. Seguí contándole al coach qué hacés.` : "Decile al coach con qué ejercicio arrancás." : done ? `Llevás ${done} de ${total} series.` : "", action: { label: done ? "Seguir entrenando" : "Empezar entrenamiento", run: onTrain } }
    : { kicker: "PLAN DE HOY", title: boot.brief.title, copy: "", action: { label: busy ? "Cargando…" : "Hablar con el coach", run: () => onNavigate("coach") } };
  if (!boot.doneToday && !session && !boot.prefs.profile.trainingModes?.includes("weights")) {
    today.kicker = "TU ENTRENAMIENTO";
    today.title = "Elegí cómo querés moverte.";
    today.copy = "Calistenia o cardio, según lo que elegiste.";
    today.action = { label: "Armar una actividad", run: () => onNavigate("coach") };
  }

  const list = session ? counted.map((e) => e.exercise.name) : boot.brief.isRestDay ? [] : names;
  return <section className={css.home}>
    <div className={css.greeting} data-tour="home">
      <p>{name?.trim() ? `Hola, ${name.trim()}.` : "Hola."}</p>
      <h1>{dayName(boot.brief.date)}</h1>
    </div>

    <article className={`today-proposal ${css.todayCard}`}>
      <p className="day-label">{today.kicker}</p>
      <h2>{today.title}</h2>
      {today.copy && <p className="brief-headline">{today.copy}</p>}
      {!open && !boot.doneToday && list.length > 0 && <ul className={css.todayList} aria-label="Ejercicios de hoy">{list.map((n, i) => <li key={`${n}${i}`}>{n}</li>)}</ul>}
      {session && !boot.doneToday && total > 0 && <div className={css.progress} aria-label={`${done} de ${total} series`}><span style={{ width: `${(done / total) * 100}%` }} /></div>}
      {today.action && <button className="button button-primary full-button" onClick={today.action.run} disabled={busy}>{today.action.label} <span aria-hidden="true">→</span></button>}
      {today.kicker === "PRIMER PASO" && <button className={css.bringPlan} onClick={() => onNavigate("routine")}>Ya tengo una en Training Center</button>}
    </article>

    <GymCard onStaff={() => onNavigate("gym")} onBook={() => onNavigate("classes")} />

    <button className={`${css.block} ${css.routineLink}`} onClick={() => onNavigate("routine")}>
      <div><h3>Mi rutina</h3><p>Qué hacés cada día, series y repeticiones.</p></div><span aria-hidden="true">›</span>
    </button>

    {features.food && food && <button className={`${css.block} ${css.foodRow}`} onClick={() => onNavigate("food")}>
      <div><h3>Comida de hoy</h3><p>{food.meals ? `${food.meals} ${food.meals === 1 ? "comida" : "comidas"} · ${fmt(food.protein)} g de proteína` : "Todavía no anotaste nada."}</p></div>
      <strong>{fmt(food.kcal)}<small> kcal</small></strong>
    </button>}
  </section>;
}
