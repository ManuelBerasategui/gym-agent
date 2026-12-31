"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { durationLabel } from "@/lib/cardio";
import { averageSpeed, pace, ROUTE_EXERCISE } from "@/lib/route";
import { getRoutes } from "@/lib/routes";
import type { SavedRoute } from "@/lib/routes";
import RouteShape from "./RouteShape";
import css from "./Route.module.css";
import structure from "./Structure.module.css";

const RouteMap = dynamic(() => import("./RouteMap"), { ssr: false, loading: () => <div className={css.mapWrap}><p className={css.loading}>Cargando mapa…</p></div> });
const num = (n: number, digits: number) => n.toLocaleString("es-AR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const day = (date: string) => new Intl.DateTimeFormat("es-AR", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(`${date}T12:00:00-03:00`));

/** Salidas guardadas: la forma de cada una y, al tocar, el mapa completo. */
export default function RouteHistory() {
  const [routes, setRoutes] = useState<SavedRoute[]>([]), [open, setOpen] = useState<SavedRoute | null>(null), [all, setAll] = useState(false);
  useEffect(() => { let alive = true; getRoutes().then((r) => { if (alive) setRoutes(r); }).catch(() => undefined); return () => { alive = false; }; }, []);
  if (!routes.length) return null;
  const speed = (r: SavedRoute) => averageSpeed(r.km ?? 0, r.seconds);
  return <section className={structure.block}>
    <div className={structure.blockHead}><h3>Tus recorridos</h3>{routes.length > 3 && <button onClick={() => setAll((v) => !v)}>{all ? "Ver menos" : "Ver todos"}</button>}</div>
    {(all ? routes : routes.slice(0, 3)).map((r) => <button key={r.id} className={css.routeRow} onClick={() => setOpen(r)}>
      <RouteShape points={r.points} />
      <span><strong>{r.km ? `${num(r.km, 2)} km` : r.name}</strong><small>{day(r.date)} · {durationLabel(r.seconds)}{speed(r) ? ` · ${num(speed(r)!, 1)} km/h` : ""}</small></span><b aria-hidden="true">›</b>
    </button>)}
    {open && createPortal(<section className={css.screen} role="dialog" aria-modal="true" aria-label="Recorrido">
      <header className={css.head}><strong>{open.name}</strong><button aria-label="Cerrar" onClick={() => setOpen(null)}>×</button></header>
      <RouteMap points={open.points} whole />
      <div className={css.panel}><p className={css.note}>{day(open.date)}</p><div className={css.stats}>
        <div className={css.big}><strong>{open.km ? num(open.km, 2) : "–"}</strong><span>km</span></div>
        <div><strong>{durationLabel(open.seconds)}</strong><span>tiempo</span></div>
        <div><strong>{speed(open) ? num(speed(open)!, 1) : "–"}</strong><span>km/h de media</span></div>
        {open.name !== ROUTE_EXERCISE.bike && <div><strong>{pace(open.km ?? 0, open.seconds) ?? "–"}</strong><span>min por km</span></div>}
      </div></div>
    </section>, document.body)}
  </section>;
}
