"use client";

import { nowDate } from "@/lib/clock";
import { Fragment, useEffect, useState } from "react";
import { dayStats } from "@/lib/effort";
import { dayMuscles, getHistoryOverview } from "@/lib/agent";
import { getFoodDiary, getFoodHistory } from "@/lib/food";
import type { HistoryOverview } from "@/types/gym";
import ExerciseProgress from "./ExerciseProgress";
import RouteHistory from "./RouteHistory";
import css from "./Structure.module.css";

const fmt = (n: number) => new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(n);
const ymd = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
const dayName = (date: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("es-AR", { ...opts, timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(`${date}T12:00:00-03:00`));

type FoodDay = { date: string; kcal: number; protein: number };

/** Historial visual: cómo viene la semana, constancia, músculos trabajados y comida. */
export default function HistoryScreen({ showFood }: { showFood: boolean }) {
  const [data, setData] = useState<HistoryOverview | null>(null);
  const [food, setFood] = useState<FoodDay[]>([]);
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let alive = true;
    getHistoryOverview().then((d) => { if (alive) setData(d); }).catch((e) => { if (alive) setError(e instanceof Error ? e.message : "No pudimos cargar tu historial."); });
    if (showFood) Promise.all([getFoodHistory(7), getFoodDiary()]).then(([past, today]) => {
      if (!alive) return;
      const byDate = new Map(past.map((d) => [d.date, d]));
      setFood(Array.from({ length: 7 }, (_, i) => {
        const date = ymd(new Date(nowDate().getTime() - (6 - i) * 86400000));
        if (i === 6) return { date, kcal: today.reduce((t, e) => t + e.nutrients.caloriesKcal, 0), protein: today.reduce((t, e) => t + e.nutrients.proteinG, 0) };
        const d = byDate.get(date);
        return { date, kcal: d?.caloriesKcal ?? 0, protein: d?.proteinG ?? 0 };
      }));
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [showFood]);

  if (error) return <section className={css.history}><p className="inline-error">{error}</p></section>;
  if (!data) return <section className={css.history}><p className="loading-copy">Cargando tu historial…</p></section>;

  const maxSessions = Math.max(data.weekPlanned, ...data.weeks.map((w) => w.sessions), 1);
  const maxMuscle = Math.max(...data.muscles.map((m) => m.sessions), 1);
  const foodDays = food.filter((d) => d.kcal > 0);
  const maxKcal = Math.max(...food.map((d) => d.kcal), 1);
  const avgKcal = foodDays.length ? foodDays.reduce((t, d) => t + d.kcal, 0) / foodDays.length : 0;
  const avgProtein = foodDays.length ? foodDays.reduce((t, d) => t + d.protein, 0) / foodDays.length : 0;
  const thisWeekKg = data.weeks[7].volumeKg, lastWeekKg = data.weeks[6].volumeKg;
  const thisWeekActive = data.days.filter((d) => d.date >= data.weekStart).reduce((t, d) => t + (d.cardioSeconds ?? 0), 0);
  const trend = lastWeekKg ? Math.round(((thisWeekKg - lastWeekKg) / lastWeekKg) * 100) : null;

  return <section className={css.history}>
    <header className={css.historyHead}>
      <p className="section-kicker">TU HISTORIAL</p>
      <h1>{data.headline}</h1>
    </header>

    <div className={css.stats}>
      <div><strong>{data.weekDone}{data.weekPlanned > 0 && <small>/{data.weekPlanned}</small>}</strong><span>esta semana</span></div>
      <div><strong>{data.streakDays}</strong><span>{data.streakDays === 1 ? "día seguido" : "días seguidos"}</span></div>
      {thisWeekKg || !thisWeekActive ? <div><strong>{fmt(thisWeekKg / 1000)}<small> t</small></strong><span>{trend === null ? "movidas" : `${trend >= 0 ? "+" : ""}${trend}% vs. anterior`}</span></div>
        : <div><strong>{fmt(thisWeekActive / 60)}<small> min</small></strong><span>de cardio</span></div>}
    </div>

    {data.days.length > 0 && <>
      <section className={css.block}>
        <div className={css.blockHead}><h3>Entrenamientos por semana</h3>{data.weekPlanned > 0 && <small>Meta: {data.weekPlanned}</small>}</div>
        <div className={css.bars} role="img" aria-label={`Entrenamientos de las últimas 8 semanas: ${data.weeks.map((w) => w.sessions).join(", ")}`}>
          {data.weekPlanned > 0 && <i className={css.goalLine} style={{ bottom: `${(data.weekPlanned / maxSessions) * 100}%` }} />}
          {data.weeks.map((w, i) => <div key={i} className={css.barCol}>
            <span className={`${css.bar} ${i === 7 ? css.barNow : ""} ${w.sessions >= data.weekPlanned && data.weekPlanned ? css.barGoal : ""}`} style={{ height: `${(w.sessions / maxSessions) * 100}%` }}><b>{w.sessions || ""}</b></span>
            <small>{w.label}</small>
          </div>)}
        </div>
      </section>

      <section className={css.block}>
        <div className={css.blockHead}><h3>Qué trabajaste</h3><small>Últimos 30 días</small></div>
        {data.muscles.map((m) => <div key={m.name} className={css.hbar}>
          <span>{m.name}</span><i><b style={{ width: `${(m.sessions / maxMuscle) * 100}%` }} /></i><small>{m.sessions}</small>
        </div>)}
      </section>

      <RouteHistory />

      <ExerciseProgress />
    </>}

    {showFood && foodDays.length > 0 && <section className={css.block}>
      <div className={css.blockHead}><h3>Comida, últimos 7 días</h3><small>{fmt(avgKcal)} kcal/día · {fmt(avgProtein)} g prot.</small></div>
      <div className={`${css.bars} ${css.barsFood}`} role="img" aria-label={`Calorías por día: ${food.map((d) => fmt(d.kcal)).join(", ")}`}>
        {food.map((d, i) => <div key={d.date} className={css.barCol}>
          <span className={`${css.bar} ${i === 6 ? css.barNow : ""}`} style={{ height: `${(d.kcal / maxKcal) * 100}%` }} title={`${fmt(d.kcal)} kcal`} />
          <small>{i === 6 ? "Hoy" : dayName(d.date, { weekday: "narrow" })}</small>
        </div>)}
      </div>
    </section>}

    {data.days.length > 0 && <section className={css.block}>
      <div className={css.blockHead}><h3>Día por día</h3></div>
      {(showAll ? data.days : data.days.slice(0, 5)).map((d) => <div className={css.recentRow} key={d.date}>
        <span className={css.recentDate}>{dayName(d.date, { weekday: "short", day: "numeric", month: "short" })}</span>
        <div><strong>{d.title}</strong><span className={css.chips}>{dayMuscles(d).map((m) => <em key={m}>{m}</em>)}</span></div>
        <small>{dayStats(d).map((line) => <Fragment key={line}>{line}<br /></Fragment>)}</small>
      </div>)}
      {data.days.length > 5 && <button className={css.more} onClick={() => setShowAll((v) => !v)}>{showAll ? "Ver menos" : `Ver los ${data.days.length}`}</button>}
    </section>}
  </section>;
}
