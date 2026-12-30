import { supabase } from "@/lib/supabase";
import { ensureAuth } from "@/lib/gym";
import { buildProgress, type ExerciseProgress } from "@/lib/progress-model";

type Row = {
  session_date: string;
  session_exercises: {
    exercise: { id: string; name: string; modality: string | null } | null;
    sets: { reps: number; weight_kg: number | string; is_warmup: boolean; is_estimated: boolean }[];
  }[];
};

/** Progreso por ejercicio de los últimos `days` días. Sin cardio, entradas en calor ni series con datos supuestos. */
export async function getExerciseProgress(days = 90): Promise<ExerciseProgress[]> {
  const uid = await ensureAuth();
  const since = new Date(Date.now() - days * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const { data, error } = await supabase
    .from("sessions")
    .select("session_date, session_exercises(exercise:exercises(id, name, modality), sets(reps, weight_kg, is_warmup, is_estimated))")
    .eq("user_id", uid)
    .gte("session_date", since)
    .order("session_date", { ascending: true });
  if (error) throw new Error(error.message);
  return buildProgress(((data ?? []) as unknown as Row[]).flatMap((session) => session.session_exercises.flatMap(({ exercise, sets }) =>
    !exercise || exercise.modality === "cardio" ? [] : [{
      exerciseId: exercise.id, name: exercise.name, date: session.session_date,
      sets: sets.filter((s) => !s.is_warmup && !s.is_estimated).map((s) => ({ reps: s.reps, weightKg: Number(s.weight_kg) })),
    }])));
}
