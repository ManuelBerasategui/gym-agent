import { logSet } from "@/lib/gym";
import type { Feel, Session, SetLog, VoiceEntry } from "@/types/gym";

// "hice 4 series de 8 con 40 kilos de press banca" -> { ejercicio, sets: 4, reps: 8, kg: 40 }

const UNITS: Record<string, number> = {
  cero: 0, uno: 1, una: 1, un: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17,
  dieciocho: 18, diecinueve: 19, veinte: 20, veintiuno: 21, veintidos: 22, veintitres: 23,
  veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
};
const TENS: Record<string, number> = {
  treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90, cien: 100, ciento: 100,
};

const normalize = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[¿?¡!]/g, " ").replace(/(?<!\d)\.|\.(?!\d)/g, " ").replace(/\s+/g, " ").trim();

/** "cuarenta y cinco" -> "45", "dos y medio" -> "2.5", "dos coma cinco" -> "2.5" */
export function wordsToDigits(text: string): string {
  const t = normalize(text).replace(/(\d),(\d)/g, "$1.$2").split(" ");
  const out: string[] = [];
  for (let i = 0; i < t.length; i++) {
    const w = t[i];
    let val: number | null = null;
    if (w in TENS) {
      val = TENS[w];
      if (t[i + 1] === "y" && t[i + 2] in UNITS && UNITS[t[i + 2]] < 10) { val += UNITS[t[i + 2]]; i += 2; }
    } else if (w in UNITS) val = UNITS[w];
    else if (/^\d+(\.\d+)?$/.test(w)) val = parseFloat(w);

    if (val === null) { out.push(w); continue; }
    if (t[i + 1] === "y" && t[i + 2] === "medio") { val += 0.5; i += 2; }
    else if (t[i + 1] === "coma" && /^\d+$/.test(t[i + 2] ?? "")) { val = parseFloat(`${val}.${t[i + 2]}`); i += 2; }
    else if (t[i + 1] === "coma" && t[i + 2] in UNITS) { val = parseFloat(`${val}.${UNITS[t[i + 2]]}`); i += 2; }
    out.push(String(val));
  }
  return out.join(" ");
}

/** Palabras sueltas que identifican cada ejercicio al hablar ("banca", "jalón"...). */
const ALIASES: Record<string, string[]> = {
  "press banca": ["banca", "press plano", "banco plano", "barra con banco plano", "banco horizontal con barra"],
  "press inclinado con barra": ["press banca inclinado", "inclinado con barra", "barra con banco inclinado", "levanté la barra con el banco inclinado"],
  "peso muerto": ["piso muerto", "peso muerto convencional", "levantamiento desde el suelo"],
  "jalon al pecho": ["jalon", "polea al pecho"], "press militar": ["militar"],
  "remo sentado": ["remo sentado"], "elevaciones laterales": ["laterales", "elevaciones"],
  "triceps en polea": ["triceps"], "dominadas asistidas": ["dominadas asistidas"], "curl de biceps": ["biceps", "curl"],
  "sentadilla": ["sentadilla"], "prensa": ["prensa"], "peso muerto rumano": ["rumano"],
  "curl femoral": ["femoral"], "elevacion de gemelos": ["gemelos"], "remo con mancuerna": ["remo con mancuerna"],
  "press inclinado con mancuernas": ["inclinado"], "press frances": ["frances"], "paja": ["pajaros"],
};

export function matchExercise(utterance: string, session: Session) {
  const u = normalize(utterance);
  let best: { id: string; name: string; score: number } | null = null;
  for (const se of session.exercises) {
    const name = normalize(se.exercise.name);
    let score = u.includes(name) ? 10 : 0;
    for (const alias of [...(ALIASES[name] ?? []), ...(se.exercise.aliases ?? []).map(normalize)]) if (u.includes(alias)) score = Math.max(score, 7);
    for (const tok of name.split(" ").filter((x) => x.length > 3)) if (u.includes(tok)) score += 1;
    if (score > 0 && (!best || score > best.score)) best = { id: se.id, name: se.exercise.name, score };
  }
  return best;
}

/** Interpreta lo que dijo el usuario. No guarda nada: devuelve qué entendió y qué falta. */
export function parseVoice(transcript: string, session: Session, fallbackExerciseId?: string, opts: { assumeDefaults?: boolean } = {}): VoiceEntry {
  const text = wordsToDigits(transcript);
  const num = "(\\d+(?:\\.\\d+)?)";

  let sets = 1, reps: number | null = null, weight: number | null = null;
  const m1 = text.match(new RegExp(`${num}\\s*series?\\s*(?:de|x|por)?\\s*${num}`)); // "4 series de 8"
  const m2 = text.match(new RegExp(`${num}\\s*(?:x|por)\\s*${num}`)); // "4 por 8"
  const mSets = text.match(new RegExp(`${num}\\s*series?`));
  const mReps = text.match(new RegExp(`${num}\\s*(?:repeticiones|repes|reps|rep)`));
  const mDuration = text.match(new RegExp(`${num}\\s*(?:minutos?|mins?)\\b`));
  if (m1) { sets = Math.round(+m1[1]); reps = Math.round(+m1[2]); }
  else if (m2) { sets = Math.round(+m2[1]); reps = Math.round(+m2[2]); }
  else if (mSets) sets = Math.round(+mSets[1]);
  if (mReps) reps = Math.round(+mReps[1]);
  const found = matchExercise(transcript, session);
  const target = found ?? (fallbackExerciseId
    ? { id: fallbackExerciseId, name: session.exercises.find((e) => e.id === fallbackExerciseId)?.exercise.name ?? "", score: 0 }
    : null);
  const planned = session.exercises.find((e) => e.id === target?.id);
  if (planned?.exercise.modality === "cardio" && reps === null && mDuration) reps = Math.round(+mDuration[1]);
  // "12 con 160", "otra de 7 con 80": repeticiones y peso sin decir "repes" ni "kilos"
  if (reps === null) {
    const rc = text.match(new RegExp(`(?:^|\\s)(?:de\\s*)?(\\d+)\\s*con\\s*${num}`));
    if (rc && +rc[1] <= 50) { reps = Math.round(+rc[1]); if (weight === null) weight = +rc[2]; }
  }

  const mKg = text.match(new RegExp(`${num}\\s*(?:kilos?|kgs?|k\\b)`)) ?? text.match(new RegExp(`(?:con|de peso|usando)\\s*${num}`));
  if (mKg) weight = +mKg[1];

  // Lo que no dijo, se completa con lo planeado para ese ejercicio.
  const assumed: VoiceEntry["assumed"] = [];
  if (opts.assumeDefaults && planned && reps === null) { reps = planned.targetReps; assumed.push("reps"); }
  if (target && (planned?.exercise.modality === "calisthenics" || planned?.exercise.modality === "cardio") && weight === null) weight = 0;
  if (opts.assumeDefaults && planned && weight === null) { weight = planned.targetWeightKg; assumed.push("weight"); }

  const missing: VoiceEntry["missing"] = [];
  if (!target) missing.push("exercise");
  if (reps === null) missing.push("reps");
  if (weight === null) missing.push("weight");
  return {
    transcript, exerciseName: target?.name ?? null, sessionExerciseId: target?.id ?? null,
    sets: Math.max(1, Math.min(sets, 10)), reps, weightKg: weight, missing, assumed,
    isWarmup: /\b(?:entrada en calor|entre en calor|calentamiento|serie de aproximacion)\b/.test(normalize(transcript)),
  };
}

/** Guarda lo que se entendió como N series. Devuelve la sesión actualizada y la última frase del coach. */
export async function logVoiceEntry(entry: VoiceEntry, feel?: Feel): Promise<{ session: Session; message: string; sets: SetLog[] }> {
  if (!entry.sessionExerciseId || entry.reps === null || entry.weightKg === null) {
    throw new Error(`Falta: ${entry.missing.join(", ")}`);
  }
  let last: Awaited<ReturnType<typeof logSet>> | null = null;
  const saved: SetLog[] = [];
  for (let i = 0; i < entry.sets; i++) {
    last = await logSet({ sessionExerciseId: entry.sessionExerciseId, reps: entry.reps, weightKg: entry.weightKg, feel, isWarmup: entry.isWarmup });
    saved.push(last.set);
  }
  const note = entry.assumed.length ? ` (asumí ${entry.reps} × ${String(entry.weightKg).replace(".", ",")} kg, lo planeado)` : "";
  return { session: last!.session, message: last!.decision.message + note, sets: saved };
}

// ---------- Micrófono (solo navegador) ----------

/* eslint-disable @typescript-eslint/no-explicit-any */
export function speechSupported(): boolean {
  return typeof window !== "undefined" && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

/** Escucha una frase en español argentino. Devuelve una función para cortar. */
/**
 * Grabar mientras se mantiene apretado (como WhatsApp). Escucha sin cortar en las pausas
 * y, al llamar a la función devuelta, entrega todo lo dicho junto. cancel=true descarta.
 */
export function listenHold(onDone: (text: string) => void, onError?: (error: string) => void, onHeard?: () => void): (cancel?: boolean) => void {
  const Rec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  if (!Rec) { onError?.("Este navegador no soporta voz. Probá con Chrome."); return () => {}; }
  const finals: string[] = []; let interim = ""; let holding = true; let cancelled = false; let delivered = false;
  let rec: any = null;
  const deliver = () => {
    if (delivered || cancelled) return;
    delivered = true;
    const text = [...finals, interim].join(" ").replace(/\s+/g, " ").trim();
    if (text) onDone(text); else onError?.("No te escuché. Mantené apretado mientras hablás.");
  };
  const start = () => {
    rec = new Rec();
    rec.lang = "es-AR"; rec.continuous = true; rec.interimResults = true;
    rec.onspeechstart = () => onHeard?.();
    rec.onresult = (e: any) => {
      onHeard?.();
      interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finals.push(t); else interim += t;
      }
    };
    rec.onerror = (e: any) => { if (e.error === "not-allowed" || e.error === "service-not-allowed") { cancelled = true; holding = false; onError?.("Necesito permiso para usar el micrófono."); } };
    // Algunos celulares cortan solos en una pausa: si todavía está apretado, seguimos escuchando.
    rec.onend = () => { if (holding && !cancelled) { if (interim) { finals.push(interim); interim = ""; } try { start(); } catch { holding = false; deliver(); } } else deliver(); };
    rec.start();
  };
  try { start(); } catch { onError?.("No pude abrir el micrófono."); }
  return (cancel = false) => { holding = false; cancelled = cancel; try { rec?.stop(); } catch { deliver(); } };
}

export function listen(onResult: (text: string) => void, onEnd?: (error?: string) => void): () => void {
  const Rec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  if (!Rec) { onEnd?.("Este navegador no soporta voz. Probá con Chrome."); return () => {}; }
  const rec = new Rec();
  rec.lang = "es-AR";
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  rec.onresult = (e: any) => onResult(e.results[0][0].transcript);
  rec.onerror = (e: any) => onEnd?.(e.error);
  rec.onend = () => onEnd?.();
  rec.start();
  return () => rec.stop();
}
