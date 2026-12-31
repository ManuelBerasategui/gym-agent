import { getPrefs, setPrefs } from "@/lib/plan";
import { supabase } from "@/lib/supabase";
import { loadSession } from "@/lib/gym";
import { argDate, bikeOverrides, recurringBikePlan } from "@/lib/schedule-model";
import type { DayKey, Session } from "@/types/gym";

export async function prepareBikeDay(session: Session | null, variant: "outdoor" | "fixed") {
  // Bici al final o en el medio de un entrenamiento ya empezado: se suma y nada más.
  if (session?.exercises.some((e) => e.sets.length)) return { session, moved: null };
  const prefs = await getPrefs();
  const date = argDate();
  const activity = variant === "outdoor" ? "bike_outdoor" : "bike_fixed";
  const change = bikeOverrides(prefs, date, activity);
  if (change.changed) await setPrefs({ trainingOverrides: change.overrides });
  let updated = session;
  if (session) {
    const pending = session.exercises.filter(e => !e.sets.length && e.exercise.muscleGroup !== "Cardio").map(e => e.id);
    if (pending.length) {
      const { error } = await supabase.from("session_exercises").delete().eq("session_id", session.id).in("id", pending);
      if (error) throw new Error(error.message);
    }
    const { error } = await supabase.from("sessions").update({ title: variant === "outdoor" ? "Bicicleta al aire libre" : "Bicicleta fija" }).eq("id", session.id);
    if (error) throw new Error(error.message);
    updated = await loadSession(session.id);
  }
  return { session: updated, moved: change.moved };
}

export async function saveBikeHabit(day: DayKey, time: string, activity: "bike_outdoor" | "bike_fixed") {
  const prefs = await getPrefs();
  const change = recurringBikePlan(prefs, day);
  if (!change.available) return false;
  const overrides = { ...prefs.trainingOverrides };
  await setPrefs({ plan: change.plan, activityHabits: { ...prefs.activityHabits, [day]: { activity, time } }, trainingOverrides: overrides });
  return true;
}
