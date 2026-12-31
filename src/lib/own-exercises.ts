import { supabase } from "@/lib/supabase";
import { ensureAuth } from "@/lib/gym";
import { plainExercise } from "@/lib/adaptive";
import { forgetCatalog, loadCatalog } from "@/lib/adaptive-session";

// Ejercicios que la gente nombra y el catálogo común no tiene. Se crean como propios la primera vez.
const NO_LOAD = { default_weight_kg: 0, equipment: "bodyweight" };
const OWN = {
  "Jalón al pecho agarre cerrado invertido": { muscle_group: "Espalda", swap_group: "espalda_vertical", default_sets: 3, default_reps: 10, default_weight_kg: 30, rest_seconds: 75, modality: "weights", equipment: "cable",
    aliases: ["jalon invertido", "jalon supino", "jalon al reves", "jalon al pecho agarre supino"] },
  "Caminata": { ...NO_LOAD, muscle_group: "Cardio", swap_group: "cardio", default_sets: 1, default_reps: 30, rest_seconds: 0, modality: "cardio", aliases: ["camine", "caminar", "caminando", "salir a caminar"] },
  "Sentadilla sin peso": { ...NO_LOAD, muscle_group: "Piernas", swap_group: "piernas_peso_corporal", default_sets: 3, default_reps: 15, rest_seconds: 60, modality: "calisthenics",
    aliases: ["sentadillas sin peso", "sentadilla con el peso del cuerpo", "sentadillas con el peso del cuerpo", "sentadillas con peso corporal", "sentadillas al aire", "sentadillas con salto"] },
} as const;
export type OwnExercise = keyof typeof OWN;

export async function ensureOwn(name: OwnExercise): Promise<void> {
  if ((await loadCatalog()).some((e) => e.name === name)) return;
  const { error } = await supabase.from("exercises").insert({ name, owner: await ensureAuth(), ...OWN[name], aliases: [...OWN[name].aliases] });
  if (error && error.code !== "23505") throw new Error(error.message);
  forgetCatalog();
}

/** Crea el ejercicio si la frase lo nombra. No se llama con preguntas. */
export async function ensureNamed(text: string): Promise<void> {
  const t = plainExercise(text);
  if (/\b(camine|caminar|caminata|caminando)\b/.test(t) && !/\b(cinta|caminadora)\b/.test(t)) await ensureOwn("Caminata");
  if (/\bsentadillas? (?:sin peso|sin carga|al aire|con salto|con (?:el )?peso (?:corporal|del cuerpo))\b/.test(t)) await ensureOwn("Sentadilla sin peso");
}
