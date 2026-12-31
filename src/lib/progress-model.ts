// Cálculo puro del progreso por ejercicio (sin Supabase, para poder probarlo solo).

export type ProgressSet = { reps: number; weightKg: number };
/** Una vez que se hizo un ejercicio, tal como sale de la base. */
export type ProgressEntry = { exerciseId: string; name: string; date: string; sets: ProgressSet[]; /** En cardio: km va en weightKg y los minutos en reps. */ cardio?: "km" | "min" };
/** Mejor serie de un día. */
export type ProgressPoint = { date: string; weightKg: number; reps: number };
/** up = la última vez fue la mejor; stuck = 3 veces seguidas sin mejorar; steady = ni una ni otra; new = una sola vez. */
export type ProgressStatus = "up" | "steady" | "stuck" | "new";
export type ExerciseProgress = {
  id: string;
  name: string;
  /** Qué se grafica: peso, repeticiones (sin peso) o kilos de ayuda (asistidos, donde menos es mejor). */
  metric: "weight" | "reps" | "assist" | "km" | "min";
  points: ProgressPoint[]; // de la más vieja a la más nueva, un punto por día
  /** Última vez menos primera vez, en la unidad de `metric`. */
  change: number;
  status: ProgressStatus;
  /** Veces seguidas, contando la última, sin superar la mejor marca anterior. */
  sinceBest: number;
};

const STUCK_AFTER = 3;

/** Positivo si `a` es mejor que `b`: primero el peso, y a igual peso las repeticiones. */
function compare(a: ProgressSet, b: ProgressSet, assisted: boolean): number {
  const byWeight = assisted ? b.weightKg - a.weightKg : a.weightKg - b.weightKg;
  return byWeight || a.reps - b.reps;
}

export const metricValue = (p: ProgressPoint, metric: ExerciseProgress["metric"]) => metric === "reps" || metric === "min" ? p.reps : p.weightKg;

export function buildProgress(entries: ProgressEntry[]): ExerciseProgress[] {
  const grouped = new Map<string, { name: string; cardio?: "km" | "min"; days: Map<string, ProgressPoint> }>();
  for (const { exerciseId, name, date, sets, cardio } of entries) {
    const assisted = /asistid/i.test(name);
    for (const set of sets) {
      const item = grouped.get(exerciseId) ?? { name, cardio, days: new Map<string, ProgressPoint>() };
      grouped.set(exerciseId, item);
      const best = item.days.get(date);
      if (!best || compare(set, best, assisted) > 0) item.days.set(date, { date, weightKg: set.weightKg, reps: set.reps });
    }
  }

  return [...grouped].map(([id, { name, cardio, days }]) => {
    const assisted = /asistid/i.test(name);
    const points = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
    const metric: ExerciseProgress["metric"] = cardio ?? (points.every((p) => p.weightKg === 0) ? "reps" : assisted ? "assist" : "weight");
    let best = points[0], sinceBest = 0;
    for (const point of points.slice(1)) {
      if (compare(point, best, assisted) > 0) { best = point; sinceBest = 0; } else sinceBest++;
    }
    const status: ProgressStatus = points.length < 2 ? "new" : sinceBest === 0 ? "up" : sinceBest >= STUCK_AFTER && !cardio ? "stuck" : "steady";
    const change = Math.round((metricValue(points[points.length - 1], metric) - metricValue(points[0], metric)) * 100) / 100;
    return { id, name, metric, points, change, status, sinceBest };
  }).sort((a, b) => b.points.length - a.points.length
    || b.points[b.points.length - 1].date.localeCompare(a.points[a.points.length - 1].date)
    || a.name.localeCompare(b.name, "es"));
}
