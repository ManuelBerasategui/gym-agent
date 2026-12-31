"use client";
import { useState } from "react";
import { dayLog, ordinal } from "@/lib/day-log";
import type { Session } from "@/types/gym";
import Sheet from "./Sheet";
import css from "./Sheet.module.css";

/** Botón "Registro de hoy": cada ejercicio con sus series. Se actualiza con cada serie anotada. */
export default function DayLog({ session }: { session: Session | null }) {
  const [open, setOpen] = useState(false);
  const log = dayLog(session), sets = log.reduce((n, e) => n + e.sets.length, 0);
  return <>
    <button type="button" className={css.open} onClick={() => setOpen(true)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" /></svg>Registro de hoy</button>
    {open && <Sheet title="Registro de hoy" onClose={() => setOpen(false)}>
      {log.length ? log.map((e) => <section className={css.exercise} key={e.id}>
        <h3>{e.name}<small>{e.sets.length} {e.sets.length === 1 ? "serie" : "series"}</small></h3>
        {e.warmup && <p>Con entrada en calor, no cuenta como serie.</p>}
        <ol>{e.sets.map((s, i) => <li key={i}><span>{ordinal(i + 1)} serie</span>{s}</li>)}</ol>
      </section>) : <p className={css.copy}>Todavía no anotaste ninguna serie. Van a ir apareciendo acá a medida que las hagas.</p>}
      {log.length > 1 && <p className={css.total}>{sets} series en {log.length} ejercicios</p>}
    </Sheet>}
  </>;
}
