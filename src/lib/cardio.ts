import { plainExercise } from "@/lib/adaptive";
import { wordsToDigits } from "@/lib/voice";
import type { BikeDraft, CardioPoint } from "../types/gym";

export function bikeVariant(text: string): BikeDraft["variant"] {
  const t = plainExercise(text);
  if (/\b(fija|estatica|indoor|spinning|stationary)\b/.test(t)) return "fixed";
  if (/\b(libre|exterior|calle|ruta|outdoor|montana)\b/.test(t)) return "outdoor";
}

export function isBike(text: string) {
  return /\b(bici|bicicleta|bicicletas|ciclismo|spinning|pedalee|pedaleando)\b/.test(plainExercise(text));
}

export function cardioMetrics(text: string): { durationSeconds?: number; distanceKm?: number } {
  // "Media hora", "hora y media" y "minuto y medio" también son tiempos.
  const t = wordsToDigits(text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(?:una )?hora y media\b/g, "90 minutos").replace(/\b(?:un )?minuto y medio\b/g, "90 segundos").replace(/\bmedia hora\b/g, "30 minutos").replace(/\bmedio minuto\b/g, "30 segundos").replace(/\bmedio (?:kilometro|km)\b/g, "500 metros"))
    .replace(/(\d+) horas y media\b/g, "$1.5 horas").replace(/(\d+) minutos y medi[oa]\b/g, "$1.5 minutos").replace(/(\d+) (?:kilometros|km) y medio\b/g, "$1.5 km");
  const amount = (pattern: RegExp) => {
    const m = t.match(pattern);
    return m ? Number(m[1].replace(",", ".")) : undefined;
  };
  const hours = amount(/(\d+(?:[.,]\d+)?)\s*(?:horas?|hrs?|h)\b/);
  const minutes = amount(/(\d+(?:[.,]\d+)?)\s*(?:minutos?|mins?|min)\b/);
  const seconds = amount(/(\d+(?:[.,]\d+)?)\s*(?:segundos?|segs?|seg)\b/);
  const km = amount(/(\d+(?:[.,]\d+)?)\s*(?:kilometros?|kms?|km)\b/);
  const meters = amount(/(\d+(?:[.,]\d+)?)\s*(?:metros?|mts?)\b/);
  const duration = hours === undefined && minutes === undefined && seconds === undefined
    ? undefined : Math.round((hours ?? 0) * 3600 + (minutes ?? 0) * 60 + (seconds ?? 0));
  const distance = km ?? (meters === undefined ? undefined : meters / 1000);
  return {
    ...(duration !== undefined && duration > 0 && duration <= 604800 ? { durationSeconds: duration } : {}),
    ...(distance !== undefined && distance > 0 && distance <= 10000 ? { distanceKm: distance } : {}),
  };
}

export function distanceBetween(a: CardioPoint, b: CardioPoint): number {
  const rad = (n: number) => n * Math.PI / 180;
  const dLat = rad(b.latitude - a.latitude), dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function durationLabel(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), rest = s % 60;
  return h ? `${h} h ${m} min` : m ? `${m} min${rest ? ` ${rest} s` : ""}` : `${rest} s`;
}
