import { durationLabel } from "@/lib/cardio";
import { plainExercise } from "@/lib/adaptive";
import type { Exercise } from "@/types/gym";

type Named = Pick<Exercise, "name" | "modality">;
type Effort = { reps: number; weightKg: number; durationSeconds?: number | null; distanceKm?: number | null };
const num = (n: number) => String(Math.round(n * 100) / 100).replace(".", ",");

/** Se aguanta, no se repite: en la plancha el número son segundos. */
export const isTimed = (e: Named) => e.modality === "calisthenics" && /\b(plancha|plank|isometric\w*|hollow|colgado|colgarse|vertical contra)\b/.test(plainExercise(e.name));
export const effortUnit = (e: Named) => e.modality === "cardio" ? "minutos" : isTimed(e) ? "segundos" : "repeticiones";
export const cardioSeconds = (s: Effort) => s.durationSeconds ?? s.reps * 60;

/** Ritmo por km, solo donde se usa: correr y caminar. */
function pace(e: Named, seconds: number, km: number): string {
  if (!/\b(correr|caminata|trote)\b/.test(plainExercise(e.name)) || km < 0.2) return "";
  const per = Math.round(seconds / km);
  return per < 3600 ? ` (${Math.floor(per / 60)}:${String(per % 60).padStart(2, "0")} por km)` : "";
}

/** Una serie como se lee: "10 × 40 kg", "12 repeticiones", "45 segundos", "30 min, 5 km (6:00 por km)". */
export function effortLabel(e: Named, s: Effort): string {
  if (e.modality === "cardio") {
    const seconds = cardioSeconds(s);
    return `${durationLabel(seconds)}${s.distanceKm ? `, ${num(s.distanceKm)} km${pace(e, seconds, s.distanceKm)}` : ""}`;
  }
  if (isTimed(e)) return `${s.reps} segundos${s.weightKg ? ` con ${num(s.weightKg)} kg` : ""}`;
  if (e.modality === "calisthenics") return `${s.reps} repeticiones${s.weightKg ? ` con ${num(s.weightKg)} kg de lastre` : ""}`;
  return `${s.reps} × ${num(s.weightKg)} kg`;
}

export type EffortTotals = { cardioSeconds?: number; distanceKm?: number; bodyReps?: number; cardioSets?: number };
/** Lo que no se mide en kilos: tiempo y distancia de cardio, y repeticiones con el propio cuerpo. */
export function effortTotals(done: { exercise: Named; sets: Effort[] }[]): EffortTotals {
  const total = { cardioSeconds: 0, distanceKm: 0, bodyReps: 0, cardioSets: 0 };
  for (const { exercise, sets } of done) for (const set of sets) {
    if (exercise.modality === "cardio") { total.cardioSeconds += cardioSeconds(set); total.distanceKm += set.distanceKm ?? 0; total.cardioSets++; }
    else if (exercise.modality === "calisthenics" && !isTimed(exercise)) total.bodyReps += set.reps;
  }
  return total;
}

/** Un día en pocas palabras: "6 series", "1.200 kg", "30 min, 5 km". Nunca "0 kg". */
export function dayStats(d: EffortTotals & { sets: number; volumeKg: number }): string[] {
  const lift = d.sets - (d.cardioSets ?? 0), whole = (n: number) => new Intl.NumberFormat("es-AR").format(n);
  return [
    ...(lift > 0 ? [`${lift} ${lift === 1 ? "serie" : "series"}`] : []),
    ...(d.volumeKg > 0 ? [`${whole(d.volumeKg)} kg`] : d.bodyReps ? [`${whole(d.bodyReps)} repes`] : []),
    ...(d.cardioSeconds ? [`${durationLabel(d.cardioSeconds)}${d.distanceKm ? `, ${num(d.distanceKm)} km` : ""}`] : []),
  ];
}
