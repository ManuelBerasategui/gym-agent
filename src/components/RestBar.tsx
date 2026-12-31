"use client";
import { useState, useSyncExternalStore } from "react";
import { sendTestPush } from "@/lib/push";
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

/** Manda un aviso real a este celular, para no enterarse en medio del entrenamiento. */
export function TestAlert({ onEnable }: { onEnable: () => Promise<string | null> }) {
  const [note, setNote] = useState(""), [busy, setBusy] = useState(false);
  return <div className={css.test}>
    <p role="status">{note || "Comprobá que te lleguen con la pantalla bloqueada."}</p>
    <button type="button" disabled={busy} onClick={() => {
      setBusy(true); setNote("Activando…");
      void onEnable().then((problem) => {
        if (problem) return problem;
        setNote("Bloqueá la pantalla ahora: llega en unos 5 segundos.");
        return sendTestPush();
      }).catch((cause: unknown) => cause instanceof Error ? cause.message : "No pude mandarlo.").then((text) => { setNote(text); setBusy(false); });
    }}>{busy ? "Mandando…" : "Mandar aviso de prueba"}</button>
  </div>;
}

type InstallEvent = Event & { prompt: () => Promise<void> };

// Chrome lo ofrece una sola vez, apenas carga la página: se guarda hasta que se abra el perfil.
let installEvent: InstallEvent | null = null;
const listeners = new Set<() => void>();
const setInstall = (event: InstallEvent | null) => { installEvent = event; listeners.forEach((notify) => notify()); };
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => { event.preventDefault(); setInstall(event as InstallEvent); });
  window.addEventListener("appinstalled", () => setInstall(null));
}
const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };

/** En Android, Chrome deja instalar la app con un botón. En iPhone este evento no existe y no se muestra nada. */
export function InstallApp() {
  const ready = useSyncExternalStore(subscribe, () => installEvent, () => null);
  if (!ready) return null;
  return <div className={css.test}>
    <p>Instalala en el celular para abrirla como cualquier app.</p>
    <button type="button" onClick={() => { void ready.prompt(); setInstall(null); }}>Instalar la app</button>
  </div>;
}
