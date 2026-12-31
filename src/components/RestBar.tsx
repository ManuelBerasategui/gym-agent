"use client";
import { useState } from "react";
import css from "./RestBar.module.css";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** Cuenta regresiva dentro del chat. */
export function RestBar({ left, alertsOn, onSkip, onEnable }: { left: number; alertsOn: boolean; onSkip: () => void; onEnable: () => Promise<string | null> }) {
  return <section className={css.bar} aria-label="Descanso">
    <div><span>Descanso</span><strong role="timer">{clock(left)}</strong><button type="button" onClick={onSkip}>Saltear</button></div>
    {!alertsOn && <AlertsButton onEnable={onEnable} />}
  </section>;
}

/** Activa los avisos en este celular y, si no se puede, dice qué falta. */
export function AlertsButton({ onEnable }: { onEnable: () => Promise<string | null> }) {
  const [problem, setProblem] = useState(""), [busy, setBusy] = useState(false);
  return <div className={css.alerts}>
    {problem ? <p role="alert">{problem}</p> : <p>Con la pantalla bloqueada no te puedo avisar todavía.</p>}
    <button type="button" disabled={busy} onClick={() => { setBusy(true); void onEnable().then((p) => { setProblem(p ?? ""); setBusy(false); }); }}>{busy ? "Activando…" : problem ? "Probar de nuevo" : "Activar avisos"}</button>
  </div>;
}
