"use client";

import { useEffect, useState } from "react";
import { dayOffset, nowDate, testMode } from "@/lib/clock";
import { endTestDay, nextTestDay } from "@/lib/test-day";
import css from "./TestDayBar.module.css";

/** Solo aparece si se entró con ?dia=1. Los demás usuarios no la ven nunca. */
export default function TestDayBar() {
  const [state, setState] = useState<{ on: boolean; offset: number; label: string }>({ on: false, offset: 0, label: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setState({ on: testMode(), offset: dayOffset(),
      label: new Intl.DateTimeFormat("es-AR", { weekday: "short", day: "numeric", month: "short", timeZone: "America/Argentina/Buenos_Aires" }).format(nowDate()) }), 0);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => { document.documentElement.toggleAttribute("data-test-day", state.on); }, [state.on]);
  if (!state.on) return null;
  const run = (work: () => Promise<void>) => {
    setBusy(true); setError("");
    work().then(() => window.location.replace(window.location.pathname)).catch((e: unknown) => { setError(e instanceof Error ? e.message : "No se pudo cambiar de día."); setBusy(false); });
  };
  return <aside className={css.bar} aria-label="Día de prueba">
    <div><strong>{state.offset ? `Probando: ${state.label}` : `Hoy: ${state.label}`}</strong>
      <small role="status">{error || (state.offset ? "Es de prueba, se borra al volver." : "Solo lo ves vos.")}</small></div>
    <button disabled={busy} onClick={() => run(nextTestDay)}>Día siguiente</button>
    {state.offset > 0 && <button disabled={busy} onClick={() => run(endTestDay)}>Volver a hoy</button>}
  </aside>;
}
