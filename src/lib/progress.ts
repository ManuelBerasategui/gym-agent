import { nowDate } from "@/lib/clock";
import { supabase } from "@/lib/supabase";
import { ensureAuth } from "@/lib/gym";
import { buildProgress, type ExerciseProgress } from "@/lib/progress-model";

type Row = {
  session_date: string;
  session_exercises: {
    exercise: { id: string; name: string; modality: string | null } | null;
    sets: { reps: number; weight_kg: number | string; is_warmup: boolean; is_estimated: boolean; duration_seconds: number | null; distance_km: number | string | null }[];
  }[];
};

/** Progreso por ejercicio de los últimos `days` días. Sin entradas en calor ni series con datos supuestos. */
export async function getExerciseProgress(days = 90): Promise<ExerciseProgress[]> {
  const uid = await ensureAuth();
  const since = new Date(nowDate().getTime() - days * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const { data, error } = await supabase
    .from("sessions")
    .select("session_date, session_exercises(exercise:exercises(id, name, modality), sets(reps, weight_kg, is_warmup, is_estimated, duration_seconds, distance_km))")
    .eq("user_id", uid)
    .gte("session_date", since)
    .order("session_date", { ascending: true });
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as unknown as Row[]).flatMap((session) => session.session_exercises.flatMap(({ exercise, sets }) => exercise
    ? [{ exercise, date: session.session_date, sets: sets.filter((s) => !s.is_warmup && !s.is_estimated) }] : []));
  // Cardio se compara por distancia si alguna vez la cargó; si no, por tiempo.
  const withKm = new Set(rows.filter((r) => r.exercise.modality === "cardio" && r.sets.some((s) => Number(s.distance_km) > 0)).map((r) => r.exercise.id));
  return buildProgress(rows.map(({ exercise, date, sets }) => {
    const base = { exerciseId: exercise.id, name: exercise.name, date };
    if (exercise.modality !== "cardio") return { ...base, sets: sets.map((s) => ({ reps: s.reps, weightKg: Number(s.weight_kg) })) };
    const km = withKm.has(exercise.id), minutes = (s: (typeof sets)[number]) => Math.max(1, Math.round((s.duration_seconds ?? s.reps * 60) / 60));
    return { ...base, cardio: km ? "km" as const : "min" as const, sets: sets.filter((s) => !km || Number(s.distance_km) > 0).map((s) => ({ reps: minutes(s), weightKg: km ? Number(s.distance_km) : 0 })) };
  }));
}
