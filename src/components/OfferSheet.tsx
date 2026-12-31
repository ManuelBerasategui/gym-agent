"use client";
import { useState } from "react";
import type { Gym } from "@/lib/gyms";
import { memberAlert, type MemberRow } from "@/lib/member-alerts";
import { DISCOUNTS, offerText, recentlyContacted, VALID_DAYS } from "@/lib/offers";
import { argDate } from "@/lib/schedule-model";
import Sheet from "./Sheet";
import css from "./Gym.module.css";
import sheet from "./Sheet.module.css";

/** Un descuento para uno o varios socios. Se ve el mensaje tal cual llega antes de mandarlo. */
export default function OfferSheet({ gym, members, onSend, onClose }: { gym: Gym; members: MemberRow[]; onSend: (member: MemberRow, body: string) => Promise<void>; onClose: (sent: number) => void }) {
  const today = argDate();
  const [picked, setPicked] = useState(() => new Set((members.length === 1 ? members : members.filter((m) => !recentlyContacted(m))).map((m) => m.userId)));
  const [percent, setPercent] = useState(20), [validDays, setValidDays] = useState(15);
  const [done, setDone] = useState<Set<string>>(new Set()), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const chosen = members.filter((m) => picked.has(m.userId) && !done.has(m.userId));

  async function send() {
    setBusy(true); setError("");
    const ok = new Set(done);
    let failed = 0;
    for (const m of chosen) {
      try { await onSend(m, offerText(m.name, gym.name, percent, validDays, today)); ok.add(m.userId); } catch { failed++; }
    }
    setDone(ok); setBusy(false);
    // Lo que ya salió no se repite: al reintentar van solo los que faltan.
    if (failed) setError(`${failed === 1 ? "Un mensaje no salió" : `${failed} mensajes no salieron`}. Tocá de nuevo para reintentar solo ${failed === 1 ? "ese" : "esos"}.`);
    else onClose(ok.size);
  }

  return <Sheet title="Ofrecer un descuento" onClose={() => onClose(done.size)}>
    <fieldset className={css.pick}><legend>Descuento</legend>{DISCOUNTS.map((n) => <button type="button" key={n} aria-pressed={percent === n} disabled={busy} onClick={() => setPercent(n)}>{n}%</button>)}</fieldset>
    <fieldset className={css.pick}><legend>Vale por</legend>{VALID_DAYS.map((n) => <button type="button" key={n} aria-pressed={validDays === n} disabled={busy} onClick={() => setValidDays(n)}>{n} días</button>)}</fieldset>
    {members.length > 1 && <fieldset className={css.people}><legend>A quiénes</legend>{members.map((m) => <label key={m.userId}><input type="checkbox" disabled={busy || done.has(m.userId)} checked={picked.has(m.userId)} onChange={() => setPicked((old) => { const next = new Set(old); if (!next.delete(m.userId)) next.add(m.userId); return next; })} />
      <span><strong>{m.name}</strong><small>{done.has(m.userId) ? "Enviado" : recentlyContacted(m) ? "Ya le escribiste hace poco" : memberAlert(m, today, gym.inactiveDays, gym.name).reason}</small></span></label>)}</fieldset>}
    <div><p className={sheet.kicker}>Le llega así</p><p className={css.preview}>{offerText((chosen[0] ?? members[0]).name, gym.name, percent, validDays, today)}</p></div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    <button className="button button-primary full-button" disabled={busy || !chosen.length} onClick={() => void send()}>{busy ? "Enviando…" : !chosen.length ? "Elegí a quién" : chosen.length === 1 ? `Enviar a ${chosen[0].name.split(" ")[0]}` : `Enviar a ${chosen.length} personas`}</button>
  </Sheet>;
}
