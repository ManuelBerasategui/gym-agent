"use client";

import { isTimed } from "@/lib/effort";
import { useEffect, useState } from "react";
import { getExerciseProgress } from "@/lib/progress";
import { metricValue, type ExerciseProgress as Progress, type ProgressPoint } from "@/lib/progress-model";
import css from "./ExerciseProgress.module.css";

const VISIBLE = 5;
const num = (n: number) => new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(n);
const day = (date: string) => new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "short", timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(`${date}T12:00:00-03:00`));
const timed = (p: Progress) => isTimed({ name: p.name, modality: "calisthenics" });
const unit = (p: Progress) => p.metric === "reps" ? timed(p) ? "seg" : "reps" : p.metric === "km" || p.metric === "min" ? p.metric : "kg";
const mark = (p: Progress, point: ProgressPoint) => p.metric === "reps" || p.metric === "min" ? `${point.reps} ${unit(p)}` : p.metric === "km" ? `${num(point.weightKg)} km en ${point.reps} min` : `${num(point.weightKg)} kg${p.metric === "assist" ? " de ayuda" : ""} × ${point.reps}`;

function statusText(p: Progress): string {
  if (p.status === "new") return "Primera vez";
  if (p.status === "up") return "↑ Mejor marca";
  if (p.status === "stuck") return `Sin mejorar hace ${p.sinceBest} veces`;
  return "Se mantiene";
}

function Chart({ progress }: { progress: Progress }) {
  const { points, metric } = progress;
  const [selected, setSelected] = useState(points.length - 1);
  const values = points.map((p) => metricValue(p, metric));
  const min = Math.min(...values), max = Math.max(...values), flat = min === max;
  const first = Date.parse(points[0].date), span = Date.parse(points[points.length - 1].date) - first;
  const x = (i: number) => 12 + ((Date.parse(points[i].date) - first) / span) * 276;
  const y = (v: number) => flat ? 50 : 88 - ((v - min) / (max - min)) * 76;
  const current = points[selected];
  const pick = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect(), at = ((event.clientX - box.left) / box.width) * 300;
    setSelected(points.reduce((near, _, i) => Math.abs(x(i) - at) < Math.abs(x(near) - at) ? i : near, 0));
  };
  return <>
    <p className={css.readout}><strong>{mark(progress, current)}</strong><span>{day(current.date)}</span></p>
    <div className={css.plot}>
      <div className={css.axis} aria-hidden="true">{flat ? <span className={css.middle}>{num(max)}</span> : <><span>{num(max)}</span><span>{num(min)}</span></>}</div>
      <svg viewBox="0 0 300 100" role="img" aria-label={`${progress.name}, ${{ reps: "repeticiones", seg: "segundos", km: "kilómetros", min: "minutos", kg: "kilos" }[unit(progress)]} por día. El detalle está en la lista de abajo.`} onPointerDown={pick} onPointerMove={pick}>
        {(flat ? [max] : [max, min]).map((v) => <line key={v} className={css.grid} x1="0" x2="300" y1={y(v)} y2={y(v)} />)}
        <polyline className={css.line} points={values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />
        <circle className={css.dot} cx={x(selected)} cy={y(values[selected])} r="5" />
      </svg>
    </div>
    <div className={css.dates} aria-hidden="true"><span>{day(points[0].date)}</span><span>{day(points[points.length - 1].date)}</span></div>
    {metric === "assist" && <p className={css.note}>En este ejercicio, menos kilos de ayuda es mejor.</p>}
  </>;
}

/** Bloque de Historial: cómo viene cada ejercicio. Si falla o no hay datos, no tapa el resto de la pantalla. */
export default function ExerciseProgress() {
  const [items, setItems] = useState<Progress[]>([]);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let alive = true;
    getExerciseProgress().then((data) => { if (alive) setItems(data); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);

  if (failed) return <p className="inline-error" role="alert">No pudimos cargar tu progreso por ejercicio.</p>;
  if (!items.length) return null;

  return <section className={css.card} aria-labelledby="exercise-progress-title">
    <div className={css.head}><h3 id="exercise-progress-title">Progreso por ejercicio</h3><small>Últimos 90 días</small></div>
    {(showAll ? items : items.slice(0, VISIBLE)).map((p) => {
      const expanded = open === p.id, last = p.points[p.points.length - 1];
      return <div className={css.item} key={p.id}>
        <button className={css.row} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : p.id)}>
          <span className={css.name}><strong>{p.name}</strong><small className={p.status === "stuck" ? css.stuck : undefined}>{statusText(p)}</small></span>
          <span className={css.value}><strong>{mark(p, last)}</strong>{p.change !== 0 && <small>{p.change > 0 ? "+" : "−"}{num(Math.abs(p.change))} {unit(p)} desde el {day(p.points[0].date)}</small>}</span>
          <svg className={css.chevron} viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
        </button>
        {expanded && <div className={css.detail}>
          {p.points.length > 1 && <Chart progress={p} />}
          <ul className={css.log} aria-label={`Últimas veces de ${p.name}`}>
            {p.points.slice(-VISIBLE).reverse().map((point) => <li key={point.date}><span>{day(point.date)}</span><span>{mark(p, point)}</span></li>)}
          </ul>
          <p className={css.note}>Se muestra la mejor serie de cada día.</p>
        </div>}
      </div>;
    })}
    {items.length > VISIBLE && <button className={css.more} onClick={() => setShowAll((v) => !v)}>{showAll ? "Ver menos" : `Ver los ${items.length} ejercicios`}</button>}
  </section>;
}
