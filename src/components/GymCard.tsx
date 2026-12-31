"use client";

import { useCallback, useEffect, useState } from "react";
import { myClasses } from "@/lib/classes";
import { getGymHome, markMessageRead, slotDay, type GymHome } from "@/lib/gyms";
import css from "./Gym.module.css";

const message = (e: unknown) => e instanceof Error ? e.message : "No se pudo. Probá de nuevo.";

/** Mi gimnasio en el inicio: mensajes del profe, próxima clase y la entrada a Reservar Clases. */
export default function GymCard({ onStaff, onBook }: { onStaff: () => void; onBook: () => void }) {
  const [home, setHome] = useState<GymHome | null>(null);
  const [next] = useState(() => myClasses()[0] ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const reload = useCallback(() => getGymHome().then(setHome).catch(() => setHome(null)), []);
  useEffect(() => { void reload(); }, [reload]);

  async function run(work: () => Promise<unknown>) {
    setBusy(true); setError("");
    try { await work(); await reload(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }

  const gym = home?.gym ?? null;
  return <>
    <button className={css.book} onClick={onBook}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2.5" /><path d="M7 3v4m10-4v4M3 10h18M9 15.5l2 2 4-4" /></svg>
      <span><strong>{next ? `Vas ${slotDay(next.startsAt)} a las ${next.time}` : "Reservar mi lugar"}</strong>{next && <small>{next.name}. Tocá para ver o cambiar.</small>}</span>
      <i aria-hidden="true">›</i>
    </button>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {gym && home?.messages.map((m) => <section key={m.id} className={`${css.card} ${css.message}`}><small>{gym.name.toUpperCase()}</small><p>{m.body}</p><button className={css.small} disabled={busy} onClick={() => void run(() => markMessageRead(m.id))}>Entendido</button></section>)}
    {gym && gym.role !== "member" && <button className={`${css.card} ${css.link}`} onClick={onStaff}><div><small>{gym.name.toUpperCase()}</small><h3>Panel del equipo</h3><p>Socios, quién viene hoy y a quién hablarle.</p></div><span aria-hidden="true">›</span></button>}
  </>;
}
