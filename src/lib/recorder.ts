import { supabase } from "@/lib/supabase";
import { ensureAuth } from "@/lib/gym";

export const MAX_SECONDS = 120;
const RATE = 16000;
export type Recording = { wav: Blob; seconds: number; peak: number };
export type Recorder = { stop: () => Promise<Recording>; cancel: () => void };

/** Une los bloques, los baja a 16 kHz (alcanza para voz y pesa poco) y arma un WAV mono. */
export function encodeWav(blocks: Float32Array[], rate: number): ArrayBuffer {
  const total = blocks.reduce((n, b) => n + b.length, 0), all = new Float32Array(total);
  let at = 0;
  for (const b of blocks) { all.set(b, at); at += b.length; }
  const step = Math.max(1, rate / RATE), outRate = Math.round(rate / step), size = Math.floor(total / step);
  const view = new DataView(new ArrayBuffer(44 + size * 2));
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  text(0, "RIFF"); view.setUint32(4, 36 + size * 2, true); text(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, outRate, true); view.setUint32(28, outRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, size * 2, true);
  for (let i = 0; i < size; i++) {
    const from = Math.floor(i * step), to = Math.min(total, Math.max(from + 1, Math.floor((i + 1) * step)));
    let sum = 0;
    for (let j = from; j < to; j++) sum += all[j];
    const v = Math.max(-1, Math.min(1, sum / (to - from)));
    view.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return view.buffer as ArrayBuffer;
}

export const canRecord = () => typeof window !== "undefined" && typeof AudioWorkletNode !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);

/** Abre el micrófono. onLevel recibe el volumen (0 a 1) unas 20 veces por segundo: con eso se mueve la pista. */
export async function startRecorder(onLevel: (level: number) => void): Promise<Recorder> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const context = new AudioContext(), blocks: Float32Array[] = [];
  let peak = 0;
  const close = () => { stream.getTracks().forEach((track) => track.stop()); if (context.state !== "closed") void context.close().catch(() => undefined); };
  try {
    await context.audioWorklet.addModule("/grabador.js");
    const source = context.createMediaStreamSource(stream), node = new AudioWorkletNode(context, "grabador", { numberOfOutputs: 1 });
    const mute = context.createGain(); mute.gain.value = 0;
    source.connect(node).connect(mute).connect(context.destination);
    const first = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("sin audio")), 2500);
      node.port.onmessage = (event: MessageEvent<Float32Array>) => {
        clearTimeout(timer); resolve();
        blocks.push(event.data);
        let sum = 0;
        for (const v of event.data) sum += v * v;
        const rms = Math.sqrt(sum / event.data.length);
        peak = Math.max(peak, rms);
        onLevel(Math.min(1, Math.sqrt(rms * 5)));
      };
    });
    await context.resume();
    await first;
  } catch (error) { close(); throw error; }
  return {
    cancel: close,
    stop: async () => {
      // Un respiro para no comerse la última sílaba.
      await new Promise((resolve) => setTimeout(resolve, 180));
      const rate = context.sampleRate;
      close();
      return { wav: new Blob([encodeWav(blocks, rate)], { type: "audio/wav" }), seconds: blocks.reduce((n, b) => n + b.length, 0) / rate, peak };
    },
  };
}

const ENDPOINT = `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}/functions/v1/transcribe`;
let available = false;
/** ¿Está publicada la transcripción con IA? Si no, la app usa el dictado del navegador. */
export async function canTranscribe(): Promise<boolean> {
  if (!available && canRecord()) available = await fetch(ENDPOINT, { signal: AbortSignal.timeout(6000) }).then((r) => r.ok).catch(() => false);
  return available;
}

export async function transcribe(wav: Blob): Promise<string> {
  await ensureAuth();
  const { data } = await supabase.auth.getSession();
  const r = await fetch(ENDPOINT, { method: "POST", signal: AbortSignal.timeout(45000), body: wav,
    headers: { "Content-Type": "audio/wav", apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "", Authorization: `Bearer ${data.session?.access_token ?? ""}` } });
  if (!r.ok) throw new Error(r.status === 429 ? "Hay mucha gente usando el coach. Probá de nuevo en un ratito." : "No pude pasar el audio a texto.");
  return String((await r.json()).text ?? "").trim();
}
