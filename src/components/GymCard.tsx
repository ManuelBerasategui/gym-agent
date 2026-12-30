"use client";

import { useCallback, useEffect, useState } from "react";
import { bookSlot, cancelReservation, getGymHome, getSlots, joinGym, markMessageRead, slotDay, slotTime, type GymHome, type Slot } from "@/lib/gyms";
import { argDate, shiftDate } from "@/lib/schedule-model";
import css from "./Gym.module.css";

const message = (e: unknown) => e instanceof Error ? e.message : "No se pudo. Probá de nuevo.";
const dayChip = (date: string, i: number) => i === 0 ? "Hoy" : i === 1 ? "Mañana" : new Intl.DateTimeFormat("es-AR", { weekday: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));

/** Mi gimnasio en el inicio: mensajes del profe, próximo turno y reservar en dos toques. */
export default function GymCard({ onStaff }: { onStaff: () => void }) {
  const [home, setHome] = useState<GymHome | null>(null);
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [share, setShare] = useState(false);
  const [date, setDate] = useState(() => argDate());
  const [loaded, setLoaded] = useState<{ date: string; slots: Slot[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const reload = useCallback(() => getGymHome().then(setHome).catch(() => setHome(null)), []);
  useEffect(() => { void reload(); }, [reload]);
  const gymId = home?.gym?.id;
  useEffect(() => {
    if (!open || !gymId) return;
    let alive = true;
    getSlots(gymId, date).then((slots) => { if (alive) setLoaded({ date, slots }); }).catch((e) => { if (alive) { setLoaded({ date, slots: [] }); setError(message(e)); } });
    return () => { alive = false; };
  }, [open, gymId, date]);

  async function run(work: () => Promise<unknown>, close = false) {
    setBusy(true); setError("");
    try { await work(); await reload(); if (close) setOpen(false); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }

  if (!home?.available) return null;
  const { gym, next, messages } = home;
  if (!gym) return <section className={css.card}>
    <div className={css.head}><div><small>MI GIMNASIO</small><h3>Reservá tu horario desde acá</h3></div>{!open && <button className={css.small} onClick={() => setOpen(true)}>Unirme</button>}</div>
    {open && <form className={css.join} onSubmit={(e) => { e.preventDefault(); void run(() => joinGym(code, share), true); }}>
      <label>Código del gimnasio<input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} autoCapitalize="characters" autoComplete="off" maxLength={12} placeholder="Te lo dan en recepción" /></label>
      <label className={css.share}><input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /><span>Dejar que los profes vean mis entrenamientos para ayudarme a mejorar</span></label>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <button className="button button-primary full-button" disabled={busy || !code.trim()}>{busy ? "Un segundo…" : "Unirme"}</button>
    </form>}
  </section>;

  const slots = loaded?.date === date ? loaded.slots : null;
  return <>
    {messages.map((m) => <section key={m.id} className={`${css.card} ${css.message}`}><small>{gym.name.toUpperCase()}</small><p>{m.body}</p><button className={css.small} disabled={busy} onClick={() => void run(() => markMessageRead(m.id))}>Entendido</button></section>)}
    {gym.role !== "member" && <button className={`${css.card} ${css.link}`} onClick={onStaff}><div><small>{gym.name.toUpperCase()}</small><h3>Panel del equipo</h3><p>Socios, quién viene hoy y a quién hablarle.</p></div><span aria-hidden="true">›</span></button>}
    <section className={css.card}>
      <div className={css.head}><div><small>{gym.name.toUpperCase()}</small><h3>{next[0] ? `Vas ${slotDay(next[0].startsAt)} a las ${slotTime(next[0].startsAt)}` : "¿Cuándo venís?"}</h3></div>
        <button className={css.small} onClick={() => { setOpen(!open); setError(""); }}>{open ? "Cerrar" : next[0] ? "Mis turnos" : "Reservar"}</button></div>
      {open && <>
        {next.map((r) => <div key={r.id} className={css.booked}><span>{slotDay(r.startsAt)}, {slotTime(r.startsAt)}</span><button disabled={busy} onClick={() => void run(() => cancelReservation(r.id).then(() => setLoaded(null)).then(() => getSlots(gym.id, date)).then((s) => setLoaded({ date, slots: s })))}>Cancelar</button></div>)}
        <div className={css.days}>{Array.from({ length: 7 }, (_, i) => shiftDate(argDate(), i)).map((d, i) => <button key={d} aria-pressed={d === date} onClick={() => { setDate(d); setError(""); }}>{dayChip(d, i)}</button>)}</div>
        {slots === null ? <p className={css.muted}>Buscando horarios…</p> : slots.length === 0 ? <p className={css.muted}>No hay horarios ese día.</p>
          : <div className={css.slots}>{slots.map((s) => <button key={s.startsAt} disabled={busy || s.mine || !s.free} className={s.mine ? css.mine : ""} onClick={() => void run(() => bookSlot(gym.id, s.startsAt), true)}>
            <strong>{slotTime(s.startsAt)}</strong><small>{s.mine ? "Tu turno" : s.free ? s.free <= 5 ? `Quedan ${s.free}` : "Libre" : "Completo"}</small></button>)}</div>}
      </>}
      {error && <p className="inline-error" role="alert">{error}</p>}
    </section>
  </>;
}
