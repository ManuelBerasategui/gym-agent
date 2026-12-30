"use client";

import { Quicksand } from "next/font/google";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { BOOKING_DAYS, bookClass, cancelClass, CLASS_TYPES, classesOn, mySede, SEDES, type ClassKey, type GymClass, type Sede } from "@/lib/classes";
import { slotDay } from "@/lib/gyms";
import { argDate, shiftDate } from "@/lib/schedule-model";
import css from "./Classes.module.css";

const font = Quicksand({ subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const WEEKDAY = ["Do", "Lu", "Ma", "Mi", "Ju", "Vi", "Sá"], MONTHS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const weekday = (date: string) => WEEKDAY[new Date(`${date}T12:00:00Z`).getUTCDay()];
const monthTitle = (month: string) => `${MONTHS[+month.slice(5) - 1]} ${month.slice(0, 4)}`;

const Pin = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" /><circle cx="12" cy="10" r="3" /></svg>;
const Person = () => <span className={css.person}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M5 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1" /></svg></span>;
const Chevron = ({ to }: { to: "left" | "right" | "down" }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={to === "left" ? "m15 5-7 7 7 7" : to === "right" ? "m9 5 7 7-7 7" : "m5 9 7 7 7-7"} /></svg>;
const Coins = () => <svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="15.5" cy="5" rx="6" ry="2.6" /><path d="M9.5 5v8M21.5 5v11c0 1.4-2.7 2.6-6 2.600M9.5 8.700c0 1.4 2.7 2.6 6 2.600s6-1.2 6-2.600m-7.5 6.200c.5.1 1 .1 1.5.1 3.3 0 6-1.2 6-2.6" /><ellipse cx="8" cy="13" rx="6" ry="2.6" /><path d="M2 13v6c0 1.4 2.7 2.6 6 2.600s6-1.2 6-2.600v-6M2 16c0 1.4 2.7 2.6 6 2.600s6-1.2 6-2.6" /></svg>;

function Places({ item }: { item: GymClass }) {
  const part = item.booked / item.capacity;
  return <div className={css.places}><strong>{item.booked}/{item.capacity}</strong><span><i data-busy={part >= 0.7 || undefined} style={{ width: `${part * 100}%` }} /></span></div>;
}

/** Reservar Clases: igual a la pantalla que el gimnasio ya usa. */
export default function ClassesScreen({ onBack }: { onBack: () => void }) {
  const [sede, setSede] = useState<Sede>(mySede);
  const [date, setDate] = useState(() => argDate());
  const [month, setMonth] = useState(() => argDate().slice(0, 7));
  const [type, setType] = useState<ClassKey | null>(null);
  const [filtering, setFiltering] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [, refresh] = useState(0);
  const sedes = useRef<HTMLDivElement>(null);

  // Las clases que ya empezaron salen solas de la lista.
  useEffect(() => { const timer = window.setInterval(() => refresh((n) => n + 1), 30000); return () => window.clearInterval(timer); }, []);
  useEffect(() => {
    const row = sedes.current, chip = row?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (row && chip) row.scrollLeft = chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
  }, []);

  const today = argDate(), all = Array.from({ length: BOOKING_DAYS + 1 }, (_, i) => shiftDate(today, i));
  const months = [...new Set(all.map((d) => d.slice(0, 7)))], at = months.indexOf(month), days = all.filter((d) => d.startsWith(month));
  const classes = classesOn(sede, date), shown = type ? classes.filter((c) => c.type === type) : classes;
  const selected = classes.find((c) => c.id === openId) ?? null;
  const title = CLASS_TYPES.find((t) => t.key === type)?.name ?? "Todas las clases";

  function goMonth(next: string) { setMonth(next); setDate(all.find((d) => d.startsWith(next))!); }
  function act(work: () => void) { setError(""); try { work(); setOpenId(null); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo. Probá de nuevo."); } }

  return <main className={`phone-app ${css.screen} ${font.className}`}>
    <header className={css.header}>
      <button onClick={onBack} aria-label="Volver"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7" /></svg></button>
      <div><h1>Reservar Clases</h1><p>Elegí tu clase</p></div>
    </header>

    <div className={css.sedes} ref={sedes}>{SEDES.map((s) => <button key={s} aria-pressed={s === sede} onClick={() => setSede(s)}><Pin />Sede {s}</button>)}</div>

    <div className={css.month}>
      <button aria-label="Mes anterior" disabled={at <= 0} onClick={() => goMonth(months[at - 1])}><Chevron to="left" /></button>
      <strong aria-live="polite">{monthTitle(month)}</strong>
      <button aria-label="Mes siguiente" disabled={at >= months.length - 1} onClick={() => goMonth(months[at + 1])}><Chevron to="right" /></button>
    </div>

    <div className={css.days} key={month}>{days.map((d) => <button key={d} aria-pressed={d === date} aria-label={slotDay(`${d}T12:00:00-03:00`)} onClick={() => setDate(d)}><strong>{+d.slice(8)}</strong><span>{weekday(d)}</span>{d === date && <i />}</button>)}</div>

    <div className={css.filter}>
      <button aria-expanded={filtering} onClick={() => setFiltering(!filtering)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18l-7 9v5l-4 3v-8Z" /></svg><span>{title}</span><b>{shown.length}</b><Chevron to="down" /></button>
      {filtering && <div>{[{ key: null, name: "Todas las clases" }, ...CLASS_TYPES].map((t) => <button key={t.name} aria-pressed={t.key === type} onClick={() => { setType(t.key); setFiltering(false); }}>{t.name}</button>)}</div>}
    </div>

    <div className={css.list}>
      {shown.map((c) => <button key={c.id} className={css.card} style={{ "--type": c.color } as CSSProperties} onClick={() => { setError(""); setOpenId(c.id); }}>
        <span className={css.when}><b>{c.time}</b><small><Coins />0</small></span>
        <span className={css.what}><strong>{c.name}</strong><small>Gimnasio</small><span className={css.coach}><Person />{c.coach}</span></span>
        <Places item={c} />
        <span className={css.where}><Pin />Training Center {c.sede}{c.mine && <em>Reservada</em>}<Chevron to="right" /></span>
      </button>)}
      {!shown.length && <p className={css.empty}>{date === today && weekday(date) !== "Do" ? "Ya no quedan clases por hoy." : "No hay clases este día."}</p>}
    </div>

    {selected && <dialog className={css.sheet} ref={(el) => { if (el && !el.open) el.showModal(); }} onClose={() => setOpenId(null)} onClick={(e) => { if (e.target === e.currentTarget) setOpenId(null); }} aria-label={selected.name}>
      <div>
        <h2>{selected.name}</h2>
        <p className={css.day}>{slotDay(selected.startsAt)}, {selected.time}</p>
        <p className={css.coach}><Person />{selected.coach}</p>
        <p className={css.place}><Pin />Training Center {selected.sede}</p>
        <Places item={selected} />
        {error && <p className="inline-error" role="alert">{error}</p>}
        {selected.mine ? <button className={css.cancel} onClick={() => act(() => cancelClass(selected.id))}>Cancelar reserva</button>
          : <button className={css.book} disabled={selected.booked >= selected.capacity} onClick={() => act(() => bookClass(selected.id))}>{selected.booked >= selected.capacity ? "Clase completa" : "Reservar"}</button>}
        <button className={css.close} onClick={() => setOpenId(null)}>Volver</button>
        <small>Versión de muestra: la reserva todavía no llega al gimnasio.</small>
      </div>
    </dialog>}
  </main>;
}
