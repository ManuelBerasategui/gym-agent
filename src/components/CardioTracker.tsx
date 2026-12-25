"use client";
import { useEffect, useRef, useState } from "react";
import { distanceBetween } from "@/lib/cardio";
import type { BikeDraft, CardioPoint } from "@/types/gym";
import css from "./CoachChat.module.css";

export default function CardioTracker({ draft, onFinish, busy }: {
  draft: BikeDraft; onFinish: (seconds: number, km?: number, route?: CardioPoint[]) => void; busy: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  const started = draft.startedAt ?? now;
  const [tracking, setTracking] = useState(false);
  const storageKey = "gym-agent-bike-route:" + started;
  const [savedPoints] = useState<CardioPoint[]>(() => {
    try {
      const raw = window.sessionStorage.getItem(storageKey);
      return raw ? JSON.parse(raw) as CardioPoint[] : [];
    } catch { return []; }
  });
  const [route, setRoute] = useState<CardioPoint[]>(savedPoints);
  const [km, setKm] = useState(() => savedPoints.slice(1).reduce((sum, p, i) => sum + distanceBetween(savedPoints[i], p), 0));
  const [hint, setHint] = useState("");
  const watch = useRef<number | null>(null);
  const points = useRef<CardioPoint[]>(savedPoints);
  const distance = useRef(km);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      window.clearInterval(timer);
      if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
    };
  }, []);
  function enableGps() {
    if (!navigator.geolocation) { setHint("Este dispositivo no ofrece ubicación."); return; }
    if (watch.current !== null) return;
    setHint("Esperando permiso y señal GPS…");
    watch.current = navigator.geolocation.watchPosition((position) => {
      if (position.coords.accuracy > 50) { setHint("Buscando una señal GPS más precisa…"); return; }
      const p = { latitude: position.coords.latitude, longitude: position.coords.longitude, timestamp: position.timestamp };
      const prev = points.current.at(-1);
      if (prev) {
        const delta = distanceBetween(prev, p);
        const elapsed = (p.timestamp - prev.timestamp) / 1000;
        if (delta < 0.005 || elapsed <= 0 || delta / elapsed > 0.025) return;
        distance.current += delta;
      }
      points.current.push(p);
      if (points.current.length > 2000) points.current = [points.current[0], ...points.current.slice(2)];
      setKm(distance.current);
      setRoute([...points.current]);
      try { window.sessionStorage.setItem(storageKey, JSON.stringify(points.current)); } catch { /* Seguimos midiendo en memoria. */ }
      setTracking(true);
      setHint("GPS activo. Mantené la app abierta para registrar el recorrido.");
    }, () => {
      if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
      watch.current = null; setTracking(false);
      setHint("No pude acceder a la ubicación. Podés anotar la distancia al finalizar.");
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  }
  function finish() {
    if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
    watch.current = null;
    const seconds = Math.max(1, Math.floor((Date.now() - started) / 1000));
    onFinish(seconds, distance.current > 0 ? Math.round(distance.current * 1000) / 1000 : undefined,
      points.current.length > 1 ? points.current : undefined);
    try { window.sessionStorage.removeItem(storageKey); } catch { /* Sin almacenamiento local. */ }
    setTracking(false);
  }
  const elapsed = Math.max(0, Math.floor((now - started) / 1000));
  const clock = [Math.floor(elapsed / 3600), Math.floor(elapsed % 3600 / 60), elapsed % 60].map(n => String(n).padStart(2, "0"));
  return <section className={css.cardioTracker} aria-label="Cronómetro de bicicleta">
    <small>Cronómetro · {draft.variant === "outdoor" ? "Al aire libre" : "Bicicleta fija"}</small>
    <strong>{elapsed >= 3600 ? clock.join(":") : clock.slice(1).join(":")}</strong>
    {draft.variant === "outdoor" && <>
      {tracking ? <span>{km.toFixed(2).replace(".", ",")} km</span> :
        <button type="button" onClick={enableGps}>Activar GPS</button>}
      {hint && <p>{hint}</p>}
    </>}
    {route.length > 1 && <RoutePreview points={route} />}
    <button type="button" disabled={busy} onClick={finish}>Finalizar bicicleta</button>
  </section>;
}

function RoutePreview({ points }: { points: CardioPoint[] }) {
  const latitudes = points.map(p => p.latitude), longitudes = points.map(p => p.longitude);
  const minLat = Math.min(...latitudes), maxLat = Math.max(...latitudes);
  const minLon = Math.min(...longitudes), maxLon = Math.max(...longitudes);
  const scale = Math.cos((minLat + maxLat) / 2 * Math.PI / 180);
  const width = (maxLon - minLon) * scale, height = maxLat - minLat;
  const factor = Math.min(280 / Math.max(width, 0.000001), 100 / Math.max(height, 0.000001));
  const line = points.map(p => `${150 + ((p.longitude - minLon) * scale - width / 2) * factor},${60 - (p.latitude - minLat - height / 2) * factor}`).join(" ");
  return <svg viewBox="0 0 300 120" role="img" aria-label="Forma del recorrido registrado" style={{ width: "100%", background: "#d5efdf", borderRadius: 12 }}>
    <polyline points={line} fill="none" stroke="#168653" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}
