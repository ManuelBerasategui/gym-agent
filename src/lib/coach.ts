import { isTimed } from "@/lib/effort";
import type { CoachContext, CoachRequest, CoachResponse } from "@/types/gym";

const round = (n: number) => Math.round(n * 2) / 2; // múltiplos de 0,5 kg

const kg = (n: number) => String(n).replace(".", ",");

function step(weightKg: number) {
  return weightKg >= 20 ? 2.5 : weightKg >= 8 ? 1 : 0.5;
}

/** Reglas de sobrecarga progresiva. Determinístico, sin red: siempre responde. */
export function decideAfterSet(ctx: CoachContext): CoachResponse {
  const { current, lastSet } = ctx;
  const weight = lastSet?.weightKg ?? current.targetWeightKg;
  const reps = lastSet?.reps ?? current.targetReps;
  const feel = lastSet?.feel ?? "ok";
  const missedReps = current.targetSets > 0 && reps < current.targetReps - 1;
  const left = current.targetSets - current.setsDone;

  // Ejercicio sin cantidad de series definida: se sigue hasta que el usuario cambie.
  if (current.targetSets === 0 && feel === "ok") return { message: "Serie anotada.", next: { weightKg: weight, reps, restSeconds: current.restSeconds }, source: "rules" };

  if (current.targetSets > 0 && left <= 0) {
    const nextName = ctx.remainingExercises[0];
    return {
      message: nextName
        ? `Ejercicio completo. Seguí con ${nextName}.`
        : "Último ejercicio completo. Cerremos la sesión.",
      source: "rules",
    };
  }

  if (current.modality === "calisthenics") {
    if (isTimed(current)) {
      const goal = feel === "easy" ? current.targetReps + 5 : feel === "hard" || missedReps ? Math.max(5, current.targetReps - 5) : current.targetReps;
      return { message: goal > current.targetReps ? `Bien. Probá aguantar ${goal} segundos la próxima.` : goal < current.targetReps ? `Bajamos a ${goal} segundos para mantener una buena técnica.` : `Bien. Mantenemos ${goal} segundos.`, next: { weightKg: weight, reps: goal, restSeconds: current.restSeconds }, source: "rules" };
    }
    if (feel === "easy") return { message: `Bien. Probá una repetición más la próxima serie: ${current.targetReps + 1}.`, next: { weightKg: weight, reps: current.targetReps + 1, restSeconds: Math.max(45, current.restSeconds - 10) }, source: "rules" };
    if (feel === "hard" || missedReps) return { message: `Bajamos a ${Math.max(1, current.targetReps - 1)} repeticiones para mantener una buena técnica.`, next: { weightKg: weight, reps: Math.max(1, current.targetReps - 1), restSeconds: current.restSeconds + 20 }, source: "rules" };
    return { message: `Bien. Mantenemos ${current.targetReps} repeticiones.`, next: { weightKg: weight, reps: current.targetReps, restSeconds: current.restSeconds }, source: "rules" };
  }

  if (current.modality === "cardio") {
    return { message: `${reps} minutos anotados. Cuando quieras, podés cerrar la actividad.`, next: { weightKg: 0, reps: current.targetReps, restSeconds: 0 }, source: "rules" };
  }

  if (feel === "hard" || missedReps) {
    const w = Math.max(0, round(weight - step(weight)));
    return {
      message: `Bajamos a ${kg(w)} kg para hacerla con buena técnica.`,
      next: { weightKg: w, reps: current.targetReps, restSeconds: current.restSeconds + 30 },
      source: "rules",
    };
  }
  if (feel === "easy") {
    const w = round(weight + step(weight));
    return {
      message: `Fácil. Subimos a ${kg(w)} kg para la próxima.`,
      next: { weightKg: w, reps: current.targetReps, restSeconds: Math.max(45, current.restSeconds - 15) },
      source: "rules",
    };
  }
  return {
    message: `Bien. Mantenemos ${kg(weight)} kg, ${left === 1 ? "queda 1 serie" : `quedan ${left} series`}.`,
    next: { weightKg: weight, reps: current.targetReps, restSeconds: current.restSeconds },
    source: "rules",
  };
}

/**
 * Punto único de entrada del coach. Hoy resuelve con reglas locales.
 * Si más adelante existe la Edge Function `coach`, solo cambia esta función
 * (la UI no se entera): mismo CoachRequest -> mismo CoachResponse.
 */
export async function askCoach(req: CoachRequest): Promise<CoachResponse> {
  if (req.kind === "after_set") return decideAfterSet(req.context);
  if (req.kind === "busy_machine") {
    return { message: "Buscando un ejercicio equivalente libre.", source: "rules" };
  }
  return { message: "Seguí con la serie y avisame cómo te sentís.", source: "rules" };
}
