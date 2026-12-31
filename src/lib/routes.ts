import { supabase } from "@/lib/supabase";
import { ensureAuth } from "@/lib/gym";
import type { CardioPoint } from "@/types/gym";

export type SavedRoute = { id: string; date: string; name: string; seconds: number; km: number | null; points: CardioPoint[] };

/** Últimas salidas guardadas con recorrido. Cada persona ve solo las suyas. */
export async function getRoutes(limit = 20): Promise<SavedRoute[]> {
  await ensureAuth();
  const { data, error } = await supabase.from("sets")
    .select("id,created_at,reps,duration_seconds,distance_km,route,session_exercise:session_exercises!inner(exercise:exercises(name),session:sessions(session_date))")
    .not("route", "is", null).order("created_at", { ascending: false }).limit(limit);
  if (error) throw new Error(error.message);
  type Row = { id: string; created_at: string; reps: number; duration_seconds: number | null; distance_km: number | null; route: CardioPoint[] | null; session_exercise: { exercise: { name: string } | null; session: { session_date: string } | null } | null };
  return ((data ?? []) as unknown as Row[]).filter((r) => Array.isArray(r.route) && r.route.length > 1).map((r) => ({
    id: r.id, date: r.session_exercise?.session?.session_date ?? r.created_at.slice(0, 10), name: r.session_exercise?.exercise?.name ?? "Salida",
    seconds: r.duration_seconds ?? r.reps * 60, km: r.distance_km === null ? null : Number(r.distance_km), points: r.route!,
  }));
}
