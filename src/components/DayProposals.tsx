"use client";
import { useState } from "react";
import { acceptedToday, laterToday, leaveForLater, toggleAccepted, type DayProposals as Proposals } from "@/lib/day-plan";
import { acceptProposal, dismissProposal } from "@/lib/proposals";
import type { CoachProposal } from "@/types/gym";
import Sheet from "./Sheet";
import css from "./Sheet.module.css";

/** Todo lo que el coach tiene para decir hoy: mejoras del día y, si queda lugar, un cambio en la rutina. */
export type Notices = { tips: Proposals | null; change: CoachProposal | null };
export const pendingCount = (n: Notices) => (n.tips?.items ?? []).filter((p) => !acceptedToday().some((x) => x.exerciseId === p.exerciseId) && !laterToday().includes(p.exerciseId)).length + (n.change ? 1 : 0);

export default function DayProposals({ notices, onChange, onClose }: { notices: Notices; /** El cambio de rutina ya se decidió. */ onChange: () => void; onClose: () => void }) {
  const [accepted, setAccepted] = useState(() => acceptedToday().map((p) => p.exerciseId));
  const [later, setLater] = useState(laterToday);
  const [change, setChange] = useState(notices.change);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const items = (notices.tips?.items ?? []).filter((p) => !later.includes(p.exerciseId));
  async function decide(yes: boolean) {
    if (!change) return;
    setBusy(true); setNote("");
    try {
      const done = yes ? await acceptProposal(change) : (await dismissProposal(change.id), "");
      setNote(done); setChange(null); onChange();
    } catch { setNote("No se pudo guardar. Probá de nuevo."); } finally { setBusy(false); }
  }
  return <Sheet title={items.length || change ? "Para mejorar hoy" : "Notificaciones"} onClose={onClose}>
    {notices.tips?.from === "usual" && items.length > 0 && <p className={css.copy}>Si hoy hacés {items.length === 1 ? "este ejercicio" : "alguno de estos ejercicios"}:</p>}
    {items.map((p) => { const on = accepted.includes(p.exerciseId); return <article className={css.proposal} key={p.exerciseId}>
      <strong>{p.message}</strong><p>{p.reason}</p>
      <div className={css.choose}>
        <button type="button" aria-pressed={on} className={on ? css.on : css.yes} onClick={() => setAccepted(toggleAccepted(p).map((x) => x.exerciseId))}>{on ? "Sumada para hoy ✓" : "Sumar a lo de hoy"}</button>
        {!on && <button type="button" onClick={() => setLater(leaveForLater(p.exerciseId))}>Ahora no</button>}
      </div>
    </article>; })}
    {change && <article className={css.proposal}>
      <strong>{change.message}</strong>
      <div className={css.choose}><button type="button" className={css.yes} disabled={busy} onClick={() => void decide(true)}>Dale</button><button type="button" disabled={busy} onClick={() => void decide(false)}>Ahora no</button></div>
    </article>}
    {note && <p className={css.copy} role="status">{note}</p>}
    {!items.length && !change && !note && <p className={css.copy}>Hoy seguí como venís. Cuando lleves varias sesiones firme con lo mismo, te aviso para subir.</p>}
    {items.length > 0 && <p className={css.copy}>{items.every((p) => p.kind === "cardio") ? "Si te cuesta, volvé a tu ritmo de siempre." : "Si te cuesta mantener la técnica, volvé a lo de siempre."}</p>}
    <button type="button" className="button button-primary full-button" onClick={onClose}>Listo</button>
  </Sheet>;
}
