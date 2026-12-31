"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { getGymHome, getMembers, getSentMessages, saveGymSettings, sendGymMessage, setFollowing, slotDay, slotTime, type Gym } from "@/lib/gyms";
import { byUrgency, memberAlert, type MemberAlert, type MemberRow } from "@/lib/member-alerts";
import { demoGym } from "@/lib/demo-gym";
import { discountIn, outcome, type SentMessage } from "@/lib/offers";
import { argDate } from "@/lib/schedule-model";
import { isTestAccount } from "@/lib/test-account";
import OfferSheet from "./OfferSheet";
import css from "./Gym.module.css";

type Item = { member: MemberRow; alert: MemberAlert };
type Tab = "attention" | "today" | "all" | "sent";
const DAYS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const LABEL = { absent: "No viene", stalled: "Estancado", dropping: "Viene menos", ok: "" };
const message = (e: unknown) => e instanceof Error ? e.message : "No se pudo. Probá de nuevo.";

/** Panel del profe: primero las personas a las que conviene hablarles y por qué. */
export default function StaffScreen() {
  const [gym, setGym] = useState<Gym | null>(null);
  const [members, setMembers] = useState<MemberRow[] | null>(null);
  const [tab, setTab] = useState<Tab>("attention");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [sent, setSent] = useState<SentMessage[]>([]);
  /** A quiénes se les está por ofrecer un descuento. */
  const [offering, setOffering] = useState<MemberRow[] | null>(null);
  const [notice, setNotice] = useState("");
  const [demo, setDemo] = useState(false);

  const load = useCallback(async () => {
    try {
      const home = await getGymHome();
      if ((!home.gym || home.gym.role === "member") && await isTestAccount()) { const d = demoGym(argDate()); setDemo(true); setGym(d.gym); setMembers(d.members); setSent(d.sent); return; }
      if (!home.gym || home.gym.role === "member") throw new Error("Este panel es para el equipo del gimnasio.");
      setGym(home.gym);
      const list = await getMembers(home.gym);
      setMembers(list);
      setSent(await getSentMessages(home.gym.id, list));
    } catch (e) { setError(message(e)); }
  }, []);
  // La primera carga y las siguientes pasan por la misma función.
  useEffect(() => { const id = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(id); }, [load]);

  const items = useMemo<Item[]>(() => !gym || !members ? [] : members.map((member) => ({ member, alert: memberAlert(member, argDate(), gym.inactiveDays, gym.name) })).sort(byUrgency), [gym, members]);
  const attention = items.filter((i) => i.alert.kind !== "ok");
  const today = items.filter((i) => i.member.nextVisit && argDate(new Date(i.member.nextVisit)) === argDate()).sort((a, b) => a.member.nextVisit!.localeCompare(b.member.nextVisit!));
  const absent = attention.filter((i) => i.alert.kind === "absent").map((i) => i.member);
  async function send(m: MemberRow, body: string) {
    if (!demo) return sendGymMessage(gym!.id, m.userId, body);
    const sentAt = new Date().toISOString();
    setSent((old) => [{ id: `${m.userId}-${sentAt}`, userId: m.userId, name: m.name, body, sentAt, read: false }, ...old]);
    setMembers((old) => old?.map((x) => x.userId === m.userId ? { ...x, lastMessageAt: sentAt } : x) ?? old);
  }
  const shown = tab === "attention" ? attention : tab === "today" ? today : items.filter((i) => i.member.name.toLocaleLowerCase("es").includes(search.trim().toLocaleLowerCase("es")));

  if (error && !members) return <section className={css.staff}><p className="inline-error" role="alert">{error}</p></section>;
  if (!gym || !members) return <section className={css.staff}><p className={css.muted}>Cargando socios…</p></section>;
  return <section className={css.staff}>
    {demo && <p className={css.muted}>Ejemplo con socios inventados: no se manda nada.</p>}
    <div className={css.tabs} role="tablist">
      <button role="tab" aria-selected={tab === "attention"} onClick={() => setTab("attention")}>Hablarles <b>{attention.length}</b></button>
      <button role="tab" aria-selected={tab === "today"} onClick={() => setTab("today")}>Vienen hoy <b>{today.length}</b></button>
      <button role="tab" aria-selected={tab === "all"} onClick={() => setTab("all")}>Todos <b>{items.length}</b></button>
      <button role="tab" aria-selected={tab === "sent"} onClick={() => setTab("sent")}>Enviados <b>{sent.length}</b></button>
    </div>
    {tab === "all" && items.length > 8 && <input className={css.search} type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por nombre" aria-label="Buscar por nombre" />}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {notice && <p className={css.muted} role="status">{notice}</p>}
    {tab === "attention" && gym.role === "admin" && absent.length > 0 && <button className={css.book} onClick={() => { setNotice(""); setOffering(absent); }}><span><strong>Ofrecer un descuento</strong><small>{absent.length === 1 ? `A ${absent[0].name.split(" ")[0]}, que no viene` : `A los ${absent.length} que no vienen`}</small></span><i aria-hidden="true">›</i></button>}
    {tab === "sent" && <Sent sent={sent} members={members} />}
    {tab !== "sent" && !shown.length && <p className={css.muted}>{!items.length ? "Todavía no hay socios cargados." : tab === "attention" ? "Todo en orden: nadie necesita un empujón hoy." : tab === "today" ? "No hay turnos reservados para lo que queda del día." : "No encontré a nadie con ese nombre."}</p>}
    {tab !== "sent" && shown.map((item) => <MemberCard key={item.member.userId} item={item} gym={gym} demo={demo} onSend={send} onOffer={() => { setNotice(""); setOffering([item.member]); }} open={selected === item.member.userId} onToggle={() => setSelected(selected === item.member.userId ? null : item.member.userId)} onChanged={load} />)}
    {gym.role === "admin" && !demo && tab !== "sent" && <Settings gym={gym} onSaved={load} />}
    {offering && <OfferSheet gym={gym} members={offering} onSend={send} onClose={(n) => { setOffering(null); if (!n) return; setNotice(n === 1 ? "Oferta enviada." : `${n} ofertas enviadas.`); if (!demo) void load(); }} />}
  </section>;
}

/** Registro: a quién se le escribió, qué se le ofreció y si volvió. */
function Sent({ sent, members }: { sent: SentMessage[]; members: MemberRow[] }) {
  if (!sent.length) return <p className={css.muted}>Todavía no mandaste mensajes. Acá vas a ver quién volvió.</p>;
  const today = argDate(), byId = new Map(members.map((m) => [m.userId, m]));
  return <>{sent.map((s) => { const result = outcome(s, byId.get(s.userId), argDate(new Date(s.sentAt)), today), off = discountIn(s.body);
    return <article className={css.card} key={s.id}><div className={css.member}><span className={css.initial}>{s.name[0]}</span><span><strong>{s.name}</strong><small>{off ? `${off}% de descuento` : "Mensaje"}, {slotDay(s.sentAt)}</small></span><em data-kind={result.kind}>{result.label}</em></div>{!off && <p className={css.muted}>{s.body}</p>}</article>; })}</>;
}

function MemberCard({ item: { member: m, alert }, gym, demo, open, onToggle, onChanged, onSend, onOffer }: { item: Item; gym: Gym; demo: boolean; onSend: (m: MemberRow, body: string) => Promise<void>; onOffer: () => void; open: boolean; onToggle: () => void; onChanged: () => Promise<void> }) {
  const [text, setText] = useState(alert.draft);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  async function run(work: () => Promise<void>, done: string) {
    setBusy(true); setNotice("");
    try { await work(); setNotice(done); if (!demo) await onChanged(); } catch (e) { setNotice(message(e)); } finally { setBusy(false); }
  }
  return <article className={css.card}>
    <button className={css.member} onClick={onToggle} aria-expanded={open}>
      {/* eslint-disable-next-line @next/next/no-img-element -- enlace firmado y temporal */}
      {m.photo ? <img src={m.photo} alt="" /> : <span className={css.initial}>{m.name[0]}</span>}
      <span><strong>{m.name}</strong><small>{alert.reason}</small>{m.nextVisit && <small className={css.next}>Viene {slotDay(m.nextVisit)} a las {slotTime(m.nextVisit)}</small>}</span>
      {alert.kind !== "ok" && <em data-kind={alert.kind}>{LABEL[alert.kind]}</em>}
    </button>
    {open && <div className={css.detail}>
      <p>{m.visits30} {m.visits30 === 1 ? "visita" : "visitas"} en 30 días; {m.visitsPrev30} en los 30 anteriores.{m.shares ? "" : " No comparte sus entrenamientos."}</p>
      {m.stalled.length > 0 && <p>Sin mejorar: {m.stalled.join(", ")}.</p>}
      {gym.role === "admin" && alert.kind === "absent" && <button className={css.offer} onClick={onOffer}>Ofrecerle un descuento</button>}
      <label>O escribile un mensaje<textarea rows={4} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} /></label>
      <div className={css.actions}><button className={css.small} aria-pressed={m.following} disabled={busy || demo} onClick={() => void run(() => setFollowing(gym.id, m.userId, !m.following), m.following ? "Ya no te aviso." : "Te aviso antes de que venga.")}>{m.following ? "Dejar de avisarme" : "Avisarme cuando venga"}</button>
        <button className="button button-primary" disabled={busy || !text.trim()} onClick={() => void run(() => onSend(m, text), "Mensaje enviado.")}>Enviar</button></div>
      {(notice || m.lastMessageAt) && <p className={css.muted} role="status">{notice || `Último mensaje: ${slotDay(m.lastMessageAt!)}.`}</p>}
    </div>}
  </article>;
}

function Settings({ gym, onSaved }: { gym: Gym; onSaved: () => Promise<void> }) {
  const [v, setV] = useState({ opensAt: gym.opensAt, closesAt: gym.closesAt, capacity: gym.capacity, inactiveDays: gym.inactiveDays, closedDays: gym.closedDays });
  const [notice, setNotice] = useState("");
  return <details className={css.card}><summary>Horarios y cupos</summary><form className={css.settings} onSubmit={(e) => { e.preventDefault(); void saveGymSettings(gym.id, v).then(onSaved).then(() => setNotice("Guardado."), (x) => setNotice(message(x))); }}>
    <label>Abre<input type="time" required value={v.opensAt} onChange={(e) => setV({ ...v, opensAt: e.target.value })} /></label>
    <label>Cierra<input type="time" required value={v.closesAt} onChange={(e) => setV({ ...v, closesAt: e.target.value })} /></label>
    <label>Lugares por turno<input type="number" min={1} max={1000} required value={v.capacity} onChange={(e) => setV({ ...v, capacity: Number(e.target.value) })} /></label>
    <label>Avisar si no viene en (días)<input type="number" min={3} max={90} required value={v.inactiveDays} onChange={(e) => setV({ ...v, inactiveDays: Number(e.target.value) })} /></label>
    <fieldset><legend>Días cerrados</legend>{DAYS.map((d, i) => <button type="button" key={d} aria-pressed={v.closedDays.includes(i)} onClick={() => setV({ ...v, closedDays: v.closedDays.includes(i) ? v.closedDays.filter((x) => x !== i) : [...v.closedDays, i] })}>{d}</button>)}</fieldset>
    <button className="button button-primary full-button">Guardar</button>{notice && <p role="status">{notice}</p>}
  </form></details>;
}
