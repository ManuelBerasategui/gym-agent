import { nowDate } from "@/lib/clock";
import type { ActivityKind, DayKey, TrainingDay, UserPrefs } from "@/types/gym";

export const WEEK_DAYS: DayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
export const DAY_NAMES: Record<DayKey, string> = { mon: "lunes", tue: "martes", wed: "miércoles", thu: "jueves", fri: "viernes", sat: "sábado", sun: "domingo" };
export const ACTIVITY_NAMES: Record<ActivityKind, string> = {
  bike_outdoor: "Bicicleta al aire libre", bike_fixed: "Bicicleta fija",
  cardio: "Cardio", calisthenics: "Calistenia",
};
export const argDate = (d = nowDate()) => d.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
export const shiftDate = (date: string, n: number) => {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const dayOf = (date: string): DayKey => WEEK_DAYS[new Date(date + "T12:00:00Z").getUTCDay()];
export function dayPlan(prefs: UserPrefs, date: string): TrainingDay | null {
  if (Object.prototype.hasOwnProperty.call(prefs.trainingOverrides, date)) return prefs.trainingOverrides[date] ?? null;
  const day = dayOf(date), habit = prefs.activityHabits[day], key = prefs.plan[day];
  return habit ? { kind: "activity", activity: habit.activity } : key ? { kind: "gym", key } : null;
}
export function planTitle(plan: TrainingDay | null, titles: Record<string, { title: string }>) {
  return !plan ? null : plan.kind === "gym" ? titles[plan.key].title : ACTIVITY_NAMES[plan.activity];
}

/** Reserva el día de bici y conserva el gimnasio desplazado en la próxima fecha libre. */
export function bikeOverrides(prefs: UserPrefs, date: string, activity: ActivityKind) {
  const current = dayPlan(prefs, date);
  const overrides = { ...prefs.trainingOverrides };
  if (current?.kind === "gym") {
    const free = Array.from({ length: 28 }, (_, i) => shiftDate(date, i + 1)).find(d => !dayPlan(prefs, d));
    if (!free) return { overrides, moved: null, changed: false };
    overrides[free] = current;
    overrides[date] = { kind: "activity", activity };
    return { overrides, moved: free, changed: true };
  }
  overrides[date] = { kind: "activity", activity };
  return { overrides, moved: null, changed: true };
}

/** Al confirmar la costumbre, mueve el gimnasio semanal a un día libre. */
export function recurringBikePlan(prefs: UserPrefs, day: DayKey) {
  const plan = { ...prefs.plan };
  if (plan[day]) {
    const start = WEEK_DAYS.indexOf(day);
    const free = Array.from({ length: 6 }, (_, i) => WEEK_DAYS[(start + i + 1) % 7])
      .find(d => !plan[d] && !prefs.activityHabits[d]);
    if (!free) return { plan, moved: null, available: false };
    plan[free] = plan[day]; plan[day] = null;
    return { plan, moved: free, available: true };
  }
  return { plan, moved: null, available: true };
}
