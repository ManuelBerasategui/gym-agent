"use client";

import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { canRecord, canTranscribe, MAX_SECONDS, startRecorder, transcribe, type Recorder } from "@/lib/recorder";
import { listenHold, speechSupported } from "@/lib/voice";
import css from "./VoiceNote.module.css";

export type VoiceState = {
  phase: "idle" | "recording" | "locked" | "sending" | "failed";
  hint: string;
  seconds: number;
  /** Volumen a lo largo del audio, para dibujar la pista. */
  levels: number[];
};
type Hold = { x: number; y: number; at: number; released: boolean; live: boolean; recorder: Recorder | null; dictation: ((cancel?: boolean) => void) | null };

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s) % 60).padStart(2, "0")}`;
const IDLE: VoiceState = { phase: "idle", hint: "", seconds: 0, levels: [] };
const HOW = "Mantené apretado para grabar y soltá para enviar.";
const micError = (e: unknown) => e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError")
  ? "Necesito permiso para usar el micrófono. Activalo en los ajustes del navegador." : "No pude abrir el micrófono. Probá de nuevo.";

/** Audio como en WhatsApp: apretar graba, soltar envía, a la izquierda cancela, hacia arriba queda fijo. */
export function useVoiceNote(onText: (text: string) => void) {
  const [state, setState] = useState<VoiceState>(IDLE);
  const hold = useRef<Hold | null>(null), button = useRef<HTMLButtonElement>(null), strip = useRef<HTMLDivElement>(null);
  const levels = useRef<number[]>([]), startedAt = useRef(0), wav = useRef<Blob | null>(null), remote = useRef(false);
  const latest = useRef(onText);
  useEffect(() => { latest.current = onText; });
  const deliver = (text: string) => latest.current(text);

  useEffect(() => { void canTranscribe().then((ok) => { remote.current = ok; }); }, []);
  useEffect(() => () => { hold.current?.recorder?.cancel(); hold.current?.dictation?.(true); hold.current = null; }, []);

  const level = (value: number) => {
    levels.current.push(value);
    button.current?.style.setProperty("--volumen", value.toFixed(2));
  };
  const reset = (hint = "") => { hold.current = null; button.current?.style.removeProperty("--volumen"); strip.current?.style.removeProperty("--corrido"); setState({ ...IDLE, hint }); };

  const recording = state.phase === "recording" || state.phase === "locked";
  const tick = useEffectEvent(() => {
    const h = hold.current;
    if (!h?.live) return;
    // El dictado del navegador no da el volumen: la pista se mueve cuando reconoce palabras.
    if (h.dictation) level(Math.max(0.06, (levels.current.at(-1) ?? 0) * 0.8));
    const seconds = (Date.now() - startedAt.current) / 1000;
    setState((s) => ({ ...s, seconds, levels: levels.current.slice(-90) }));
    if (seconds >= MAX_SECONDS) void finish(false);
  });
  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(tick, 70);
    return () => window.clearInterval(timer);
  }, [recording]);

  async function read(audio: Blob) {
    setState((s) => ({ ...s, phase: "sending", hint: "" }));
    try {
      const text = await transcribe(audio);
      wav.current = null;
      if (!text) { reset("No se entendió nada en el audio. Probá más cerca del micrófono."); return; }
      reset(); deliver(text);
    } catch (e) {
      setState((s) => ({ ...s, phase: "failed", hint: e instanceof Error && !(e instanceof DOMException) && !(e instanceof TypeError) ? e.message : "Se cortó la conexión." }));
    }
  }

  async function start(x: number, y: number) {
    if (hold.current || state.phase === "sending") return;
    const viaAi = remote.current && canRecord();
    if (!viaAi && !speechSupported()) { reset("Este navegador no permite grabar. Escribime o probá con Chrome o Safari."); return; }
    const h: Hold = { x, y, at: Date.now(), released: false, live: false, recorder: null, dictation: null };
    hold.current = h; levels.current = []; startedAt.current = Date.now(); wav.current = null;
    setState({ ...IDLE, phase: "recording" });
    if (!viaAi) {
      h.live = true;
      h.dictation = listenHold((text) => { reset(); deliver(text); }, (error) => reset(error), () => level(0.45 + Math.random() * 0.4));
      return;
    }
    try {
      const recorder = await startRecorder((value) => { if (hold.current === h) level(value); });
      // Soltó mientras el teléfono pedía permiso o abría el micrófono.
      if (hold.current !== h || h.released) { recorder.cancel(); if (hold.current === h) reset(HOW); return; }
      h.recorder = recorder; h.live = true; startedAt.current = Date.now();
      navigator.vibrate?.(15);
    } catch (e) { if (hold.current === h) reset(micError(e)); }
  }

  async function finish(cancel: boolean) {
    const h = hold.current;
    if (!h) return;
    const short = Date.now() - h.at < 500;
    if (h.dictation) {
      h.dictation(cancel || short);
      if (cancel || short) reset(cancel ? "Audio cancelado." : HOW); else { hold.current = null; setState((s) => ({ ...s, phase: "sending" })); }
      return;
    }
    if (!h.recorder) { h.released = true; if (cancel || short) reset(cancel ? "Audio cancelado." : HOW); return; }
    hold.current = null;
    if (cancel || short) { h.recorder.cancel(); reset(cancel ? "Audio cancelado." : HOW); return; }
    setState((s) => ({ ...s, phase: "sending" }));
    const audio = await h.recorder.stop();
    if (audio.peak < 0.004) { reset("No te escuché. Hablá más cerca del micrófono."); return; }
    wav.current = audio.wav;
    await read(audio.wav);
  }

  function move(x: number, y: number) {
    const h = hold.current;
    if (!h || state.phase !== "recording") return;
    const left = Math.min(0, x - h.x), up = h.y - y;
    strip.current?.style.setProperty("--corrido", `${Math.max(-90, left)}px`);
    if (left < -90) { navigator.vibrate?.(10); void finish(true); }
    else if (up > 70 && left > -45) { strip.current?.style.removeProperty("--corrido"); setState((s) => ({ ...s, phase: "locked" })); }
  }

  return {
    state, button, strip, move,
    down: (x: number, y: number) => void start(x, y),
    up: () => { if (state.phase !== "locked") void finish(false); },
    send: () => void finish(false),
    cancel: () => void finish(true),
    retry: () => { if (wav.current) void read(wav.current); },
    discard: () => { wav.current = null; reset(); },
  };
}

/** Reemplaza al campo de texto mientras se graba. */
export function VoiceStrip({ state, strip, onCancel }: { state: VoiceState; strip: RefObject<HTMLDivElement | null>; onCancel: () => void }) {
  const locked = state.phase === "locked";
  return <div ref={strip} className={css.strip}>
    {locked ? <button type="button" className={css.trash} onClick={onCancel} aria-label="Borrar audio"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg></button> : <i className={css.dot} aria-hidden="true" />}
    <time className={css.time}>{clock(state.seconds)}</time>
    <Track levels={state.levels} live />
    {!locked && <span className={css.slide}><b aria-hidden="true">‹</b> Cancelar</span>}
    <span className={css.srOnly} role="status">Grabando</span>
  </div>;
}

/** El candado que aparece arriba del micrófono: subir el dedo deja la grabación fija. */
export function LockHint() {
  return <span className={css.lock} aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="6" y="11" width="12" height="9" rx="2" /><path d="M9 11V8a3 3 0 0 1 6 0v3" /></svg><b>⌃</b></span>;
}

const BARS = 34;
function Track({ levels, live = false }: { levels: number[]; live?: boolean }) {
  // En vivo entran por la derecha; ya grabado, se reparte el audio entero.
  const bars = live ? [...Array<number>(BARS).fill(0), ...levels].slice(-BARS)
    : Array.from({ length: BARS }, (_, i) => levels[Math.floor((i / BARS) * levels.length)] ?? 0);
  return <span className={css.track} aria-hidden="true">{bars.map((v, i) => <i key={i} style={{ height: `${Math.round(10 + v * 90)}%` }} />)}</span>;
}

/** El audio en la charla mientras se pasa a texto, o si falló. */
export function VoiceBubble({ state, onRetry, onDiscard }: { state: VoiceState; onRetry: () => void; onDiscard: () => void }) {
  return <div className={css.bubble}>
    <div><Track levels={state.levels} /><time>{clock(state.seconds)}</time></div>
    {state.phase === "failed" ? <p role="alert">{state.hint} <button type="button" onClick={onRetry}>Reintentar</button><button type="button" onClick={onDiscard}>Borrar</button></p> : <p role="status">Pasando a texto…</p>}
  </div>;
}
