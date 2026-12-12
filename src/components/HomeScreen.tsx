"use client";

import { useEffect, useState } from "react";
import { musclesOf } from "@/lib/agent";
import { getFoodDiary } from "@/lib/food";
import type { AgentBoot, Session } from "@/types/gym";
import type { AppPage, Features } from "./AppShell";
import css from "./Structure.module.css";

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
};

/** Pantalla principal: saludo, semana, lo de hoy con un solo botón, últimos entrenamientos y comida. */
export default function HomeScreen({ boot, session, name, features, busy, onLoadRoutine, onTrain, onNavigate }: Props) {
  const [food, setFood] = useState<{ kcal: number; protein: number; meals: number } | null>(null);
  useEffect(() => {
    if (!features.food) return;
    let alive = true;
    getFoodDiary().then((entries) => {
      if (alive) setFood({ kcal: entries.reduce((t, e) => t + e.nutrients.caloriesKcal, 0), protein: entries.reduce((t, e) => t + e.nutrients.proteinG, 0), meals: entries.length });
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [features.food]);

  const total = session?.exercises.reduce((t, e) => t + e.targetSets, 0) ?? 0;
  const done = session?.exercises.reduce((t, e) => t + Math.min(e.sets.length, e.targetSets), 0) ?? 0;
  const today = boot.doneToday ? { kicker: "HOY", title: "Ya entrenaste.", copy: "Buen laburo. Mañana seguimos.", action: null }
    : boot.brief.isRestDay && !session ? { kicker: "HOY", title: "Hoy descansás.", copy: "Recuperar también es entrenar.", action: null }
    : session ? { kicker: "HOY TOCA", title: session.title, copy: done ? `Llevás ${done} de ${total} series.` : boot.brief.headline, action: { label: done ? "Seguir entrenando" : "Empezar entrenamiento", run: onTrain } }
    : { kicker: "HOY TOCA", title: boot.brief.title, copy: boot.brief.headline, action: { label: busy ? "Cargando…" : "Cargar la rutina", run: onLoadRoutine } };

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
    </article>

    <button className={`${css.block} ${css.routineLink}`} onClick={() => onNavigate("routine")}>
      <div><h3>Mi rutina</h3><p>Qué hacés cada día, series y repeticiones.</p></div><span aria-hidden="true">›</span>
    </button>

    {boot.recent.length > 0 && <section className={css.block}>
      <div className={css.blockHead}><h3>Últimos entrenamientos</h3>{features.history && <button onClick={() => onNavigate("history")}>Ver todo</button>}</div>
      {boot.recent.map((h) => <div className={css.recentRow} key={h.date}>
        <span className={css.recentDate}>{shortDate(h.date)}</span>
        <div><strong>{h.title}</strong><span className={css.chips}>{musclesOf(h.title).map((m) => <em key={m}>{m}</em>)}</span></div>
        <small>{h.sets} series</small>
      </div>)}
    </section>}

    {features.food && food && <button className={`${css.block} ${css.foodRow}`} onClick={() => onNavigate("food")}>
      <div><h3>Comida de hoy</h3><p>{food.meals ? `${food.meals} ${food.meals === 1 ? "comida" : "comidas"} · ${fmt(food.protein)} g de proteína` : "Todavía no anotaste nada."}</p></div>
      <strong>{fmt(food.kcal)}<small> kcal</small></strong>
    </button>}
  </section>;
}
