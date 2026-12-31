"use client";
import { useEffect, useState } from "react";
import { getDayDetail, type DayDetail } from "@/lib/agent";
import { DAY_NAMES, dayOf } from "@/lib/schedule-model";
import type { CalendarDay } from "@/types/gym";
import Sheet from "./Sheet";
import css from "./Sheet.module.css";

/** Un día del calendario: lo que hizo, serie por serie, o lo que toca. */
export default function DaySheet({ day, onClose }: { day: CalendarDay; onClose: () => void }) {
  const [detail, setDetail] = useState<DayDetail | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    getDayDetail(day.date).then((d) => { if (alive) setDetail(d); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [day.date]);
  const name = DAY_NAMES[dayOf(day.date)], title = `${name.charAt(0).toUpperCase()}${name.slice(1)} ${Number(day.date.slice(8))}`;
  const what = detail?.done.length ? day.done?.title ?? "Entrenamiento" : day.plannedTitle;
  return <Sheet title={title} onClose={onClose}>
    {what && <p className={css.kicker}>{detail?.done.length ? "Hiciste" : day.isToday ? "Hoy toca" : detail?.past ? "Tocaba" : "Toca"}: {what}</p>}
    {failed ? <p className="inline-error" role="alert">No pudimos cargar este día. Cerralo y probá de nuevo.</p>
      : !detail ? <p className={css.copy}>Cargando…</p>
      : detail.done.length ? detail.done.map((e, i) => <section className={css.exercise} key={i}><h3>{e.name}</h3><ol>{e.sets.map((s, n) => <li key={n}>{e.sets.length > 1 && <span>Serie {n + 1}</span>}{s}</li>)}</ol></section>)
      : detail.planned.length ? detail.planned.map((e, i) => <section className={css.exercise} key={i}><h3>{e.name}</h3><p>{e.plan}</p></section>)
      : <p className={css.copy}>{detail.past ? "Ese día no entrenaste." : "Día de descanso."}</p>}
  </Sheet>;
}
