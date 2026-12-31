"use client";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { readRide } from "@/lib/route";
import type { BikeDraft, CardioPoint } from "@/types/gym";
import css from "./CoachChat.module.css";

const RouteTracker = dynamic(() => import("./RouteTracker"), { ssr: false });
type Props = { draft: BikeDraft; busy: boolean; onFinish: (seconds: number, km?: number, route?: CardioPoint[]) => Promise<boolean> };

/** Bici desde el chat: con mapa al aire libre, con cronómetro si es fija. */
export default function CardioTracker(props: Props) {
  return props.draft.variant === "outdoor" ? <OutdoorBike {...props} /> : <FixedBike {...props} />;
}

function OutdoorBike({ onFinish, busy }: Props) {
  const [open, setOpen] = useState(() => Boolean(readRide("chat"))), [saved, setSaved] = useState(open);
  return <section className={css.cardioTracker} aria-label="Bicicleta con mapa">
    <button type="button" disabled={busy} onClick={() => setOpen(true)}>{saved ? "Volver al recorrido" : "Abrir el mapa"}</button>
    <p>Si ya saliste, contame cuánto tiempo y cuántos km hiciste.</p>
    {open && <RouteTracker kind="bike" owner="chat" onClose={() => { setOpen(false); setSaved(Boolean(readRide("chat"))); }}
      onSave={async (r) => { if (!await onFinish(r.seconds, r.km, r.route)) throw new Error("Sin guardar"); setOpen(false); setSaved(false); }} />}
  </section>;
}

function FixedBike({ draft, onFinish, busy }: Props) {
  const [now, setNow] = useState(Date.now);
  const started = draft.startedAt ?? now;
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const elapsed = Math.max(0, Math.floor((now - started) / 1000));
  const clock = [Math.floor(elapsed / 3600), Math.floor(elapsed % 3600 / 60), elapsed % 60].map(n => String(n).padStart(2, "0"));
  return <section className={css.cardioTracker} aria-label="Cronómetro de bicicleta">
    <small>Cronómetro · Bicicleta fija</small>
    <strong>{elapsed >= 3600 ? clock.join(":") : clock.slice(1).join(":")}</strong>
    <button type="button" disabled={busy} onClick={() => void onFinish(Math.max(1, Math.floor((Date.now() - started) / 1000)))}>Finalizar bicicleta</button>
  </section>;
}
