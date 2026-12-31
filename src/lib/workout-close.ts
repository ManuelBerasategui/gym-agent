import { supabase } from "@/lib/supabase";
import { BUILDING_TITLE, isOpenSession, primaryMuscle } from "@/lib/adaptive";
import { finishSession } from "@/lib/gym";
import { TEMPLATES } from "@/lib/plan";
import { argDay, getRoutine, saveRoutine } from "@/lib/routines";
import { setPrefs } from "@/lib/plan";
import type { Routine, Session, SessionSummary, TemplateKey } from "@/types/gym";

/** A qué rutina corresponde lo que se hizo, según los músculos con más series. */
export function groupOf(session: Session): TemplateKey {
  const count = { push: 0, pull: 0, legs: 0, other: 0 };
  for (const e of session.exercises.filter((x) => x.sets.length)) {
    const muscle = primaryMuscle(e.exercise);
    const key = ["pecho", "hombros", "triceps"].includes(muscle) ? "push" : ["espalda", "biceps"].includes(muscle) ? "pull" : muscle === "piernas" ? "legs" : "other";
    count[key] += e.sets.length;
  }
  const total = count.push + count.pull + count.legs;
  const top = (["push", "pull", "legs"] as const).reduce((a, b) => count[b] > count[a] ? b : a);
  return total && count[top] / total >= 0.65 ? top : "full";
}

/** Cierra el entrenamiento. Si se estaba armando la rutina, la guarda con lo que se hizo. */
export async function closeWorkout(session: Session): Promise<{ summary: SessionSummary; routine: Routine | null }> {
  const done = session.exercises.filter((e) => e.sets.length);
  let routine: Routine | null = null;
  if (isOpenSession(session) && done.length) {
    const key = groupOf(session);
    const cardio = done.every((e) => e.exercise.modality === "cardio"), body = done.every((e) => e.exercise.modality === "calisthenics" || e.exercise.modality === "cardio");
    const title = cardio ? done.length === 1 ? done[0].exercise.name : "Cardio" : body && session.title !== BUILDING_TITLE ? done.some((e) => e.exercise.modality === "cardio") ? "Calistenia y cardio" : "Calistenia" : TEMPLATES[key].title;
    if (session.title === BUILDING_TITLE && !cardio) {
      const current = await getRoutine(key);
      if (current.custom && current.items.length) {
        // Ya tenía una rutina propia de este grupo: no se pisa, solo se le asigna el día.
        await setPrefs({ plan: { [argDay(0)]: key } });
        routine = await getRoutine(key);
      } else {
        routine = await saveRoutine(key, [...done].sort((a, b) => a.sets[0].createdAt.localeCompare(b.sets[0].createdAt)).map((e) => ({
          name: e.exercise.name, sets: e.sets.length, reps: e.sets[0].reps, weightKg: Math.max(...e.sets.map((s) => s.weightKg)), known: true,
        })), [argDay(0)]);
      }
    }
    const { error } = await supabase.from("sessions").update({ title }).eq("id", session.id);
    if (error) throw new Error(error.message);
  }
  return { summary: await finishSession(session.id), routine };
}

export const savedRoutineText = (routine: Routine) => `Guardé lo de hoy en tu rutina de ${routine.title.toLowerCase()}, para este día de la semana. La seguimos armando la próxima.`;
