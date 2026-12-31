"use client";

import dynamic from "next/dynamic";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { addFix, averageSpeed, currentSpeed, MAX_ERROR, newRide, pace, pause, readRide, resume, rideSeconds, writeRide } from "@/lib/route";
import type { Ride, RouteKind } from "@/lib/route";
import type { CardioPoint } from "@/types/gym";
import css from "./Route.module.css";

const RouteMap = dynamic(() => import("./RouteMap"), { ssr: false, loading: () => <div className={css.mapWrap}><p className={css.loading}>Cargando mapa…</p></div> });
const num = (n: number, digits: number) => n.toLocaleString("es-AR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const clock = (s: number) => [...(s >= 3600 ? [Math.floor(s / 3600)] : []), Math.floor(s % 3600 / 60), s % 60].map((n, i) => i ? String(n).padStart(2, "0") : String(n)).join(":");

export type RideResult = { kind: RouteKind; seconds: number; km?: number; route?: CardioPoint[] };
type Props = { kind: RouteKind; owner: Ride["owner"]; onSave: (result: RideResult) => Promise<void>; onClose: () => void };

/** Salida en vivo: mapa, km, tiempo y velocidad media mientras se mueve. */
export default function RouteTracker({ kind: asked, owner, onSave, onClose }: Props) {
  const [ride, setRide] = useState<Ride | null>(() => readRide(owner));
  const kind = ride?.kind ?? asked;
  const [now, setNow] = useState(Date.now);
  const [here, setHere] = useState<{ latitude: number; longitude: number; accuracy: number; at: number } | null>(null);
  const [problem, setProblem] = useState<"" | "denied" | "none">("");
  const [step, setStep] = useState<"ride" | "review" | "discard">("ride");
  const [saving, setSaving] = useState(false), [error, setError] = useState("");
  const [restored] = useState(() => Boolean(ride));
  const latest = useRef(ride), written = useRef(0), lock = useRef<WakeLockSentinel | null>(null);
  const running = Boolean(ride) && ride!.pausedAt === null;

  function update(next: Ride, force = false) {
    latest.current = next; setRide(next);
    if (force || Date.now() - written.current > 3000) { writeRide(next); written.current = Date.now(); }
  }

  const onFix = useEffectEvent((position: GeolocationPosition) => {
    const { latitude, longitude, accuracy } = position.coords;
    setProblem(""); setNow(Date.now()); setHere({ latitude, longitude, accuracy, at: Date.now() });
    const current = latest.current;
    if (!current) return;
    // Algunos celulares mandan la hora del GPS corrida: se usa la del reloj de la app.
    const next = addFix(current, { latitude, longitude, accuracy, timestamp: Date.now() });
    if (next !== current) update(next);
  });

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!navigator.geolocation) { const timer = window.setTimeout(() => setProblem("none"), 0); return () => window.clearTimeout(timer); }
    const id = navigator.geolocation.watchPosition((p) => onFix(p), (e) => { if (e.code === e.PERMISSION_DENIED) setProblem("denied"); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [attempt]);

  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);

  // La pantalla no se apaga mientras corre la salida. Al volver a la app hay que pedirlo de nuevo.
  useEffect(() => {
    if (!running) return;
    let alive = true;
    const ask = async () => {
      if (document.visibilityState !== "visible") { if (latest.current) writeRide(latest.current); return; }
      setNow(Date.now());
      try { const next = await navigator.wakeLock?.request("screen"); if (!alive) void next?.release(); else lock.current = next ?? null; } catch { /* Sin batería o sin soporte: la app avisa que no la bloquees. */ }
    };
    void ask();
    document.addEventListener("visibilitychange", ask);
    return () => { alive = false; document.removeEventListener("visibilitychange", ask); void lock.current?.release().catch(() => undefined); lock.current = null; };
  }, [running]);

  // La página de atrás queda quieta.
  useEffect(() => { const before = document.body.style.overflow; document.body.style.overflow = "hidden"; return () => { document.body.style.overflow = before; }; }, []);

  function begin() {
    const at = Date.now(); setNow(at);
    let next = newRide(kind, owner, at);
    if (here && at - here.at < 10000) next = addFix(next, { ...here, timestamp: at });
    update(next, true);
  }
  const stop = () => { const at = Date.now(); setNow(at); if (latest.current) update(pause(latest.current, at), true); };
  const go = () => { const at = Date.now(); setNow(at); if (latest.current) update(resume(latest.current, at), true); };
  function discard() { writeRide(null); onClose(); }

  const km = ride?.km ?? 0, seconds = ride ? rideSeconds(ride, now) : 0, average = averageSpeed(km, seconds), rhythm = pace(km, seconds);
  async function save() {
    if (!ride || saving) return;
    setSaving(true); setError("");
    try {
      await onSave({ kind, seconds: Math.max(1, seconds), ...(km >= 0.03 ? { km: Math.round(km * 100) / 100 } : {}), ...(ride.points.length > 1 ? { route: ride.points } : {}) });
      writeRide(null);
    } catch { setError("No se pudo guardar. Tu salida sigue acá: revisá la conexión y probá de nuevo."); setSaving(false); }
  }

  const weak = here && here.accuracy > MAX_ERROR, lost = running && (!here || now - here.at > 20000);
  const signal = problem === "denied" ? "La ubicación está bloqueada para esta app. Activala en los ajustes del navegador o del celular y tocá Reintentar."
    : problem === "none" ? "Este dispositivo no tiene ubicación."
    : !here ? "Buscando señal GPS…" : lost ? "Sin señal GPS. Sigo buscando." : weak ? "Señal floja. Salí a un lugar abierto." : "";
  const title = kind === "bike" ? "Salida en bici" : "Salida a correr";
  const stats = <div className={css.stats}>
    <div className={css.big}><strong>{num(km, 2)}</strong><span>km</span></div>
    <div className={css.big}><strong>{clock(seconds)}</strong><span>tiempo</span></div>
    <div><strong>{average === null ? "–" : num(average, 1)}</strong><span>km/h de media</span></div>
    {kind === "run" ? <div><strong>{rhythm ?? "–"}</strong><span>min por km</span></div>
      : step === "ride" && <div><strong>{ride ? num(currentSpeed(ride, now), 1) : "–"}</strong><span>km/h ahora</span></div>}
  </div>;

  return createPortal(<section className={css.screen} role="dialog" aria-modal="true" aria-label={title}>
    <header className={css.head}>
      <strong>{step === "review" ? "Tu salida" : title}</strong>
      <button type="button" aria-label="Cerrar" onClick={() => { if (!ride) onClose(); else { stop(); setStep("discard"); } }}>×</button>
    </header>
    <RouteMap points={ride?.points ?? []} here={here} whole={step === "review" && (ride?.points.length ?? 0) > 1} key={step === "review" ? "review" : "live"} />
    <div className={css.panel}>
      {stats}
      {step === "discard" ? <>
        <p className={css.note}>¿Querés borrar esta salida? No se puede recuperar.</p>
        <div className={css.actions}><button type="button" className={css.plain} onClick={() => setStep("ride")}>Volver</button><button type="button" className={css.danger} onClick={discard}>Borrar</button></div>
      </> : step === "review" ? <>
        {ride?.gap && <p className={css.note}>Hubo un rato sin señal GPS. Los km pueden quedar un poco cortos.</p>}
        {km < 0.03 && <p className={css.note}>No llegué a medir distancia. Se guarda solo el tiempo.</p>}
        {error && <p className={css.error} role="alert">{error}</p>}
        <div className={css.actions}><button type="button" className={css.plain} disabled={saving} onClick={() => setStep("ride")}>Volver</button><button type="button" className={css.main} disabled={saving} onClick={() => void save()}>{saving ? "Guardando…" : "Guardar salida"}</button></div>
      </> : <>
        <p className={css.note} role="status">{signal || (!ride ? "Señal GPS lista." : running ? "Dejá la app abierta y la pantalla prendida: si bloqueás el celular, deja de medir." : restored && ride.points.length ? "Salida en pausa. Tocá Seguir para retomarla." : "En pausa. Lo que te muevas ahora no suma.")}</p>
        {problem === "denied" && <button type="button" className={css.plain} onClick={() => { setProblem(""); setAttempt((n) => n + 1); }}>Reintentar</button>}
        <div className={css.actions}>{!ride ? <button type="button" className={css.main} disabled={Boolean(problem)} onClick={begin}>Empezar</button>
          : running ? <button type="button" className={css.main} onClick={stop}>Pausar</button>
          : <><button type="button" className={css.plain} onClick={() => setStep("review")}>Terminar</button><button type="button" className={css.main} onClick={go}>Seguir</button></>}</div>
      </>}
    </div>
  </section>, document.body);
}
