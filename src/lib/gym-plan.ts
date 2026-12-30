import { supabase } from "@/lib/supabase";
import { ensureAuth, loadPrevious } from "@/lib/gym";
import { setPrefs } from "@/lib/plan";
import { getRoutine, resolveExercises, ROUTINE_KEYS } from "@/lib/routines";
import type { ParsedRoutineItem, Routine, RoutineItem, TemplateKey } from "@/types/gym";

/**
 * Plan de MUESTRA con la forma en que el gimnasio guarda las rutinas: plan, días, bloques y ejercicios.
 * El día 1 sale de la app del gimnasio; los demás son inventados. Con los datos reales, solo cambia de dónde sale PLAN:
 * loadGymPlan lo deja en la cuenta del socio y desde ahí lo usan el entrenamiento, el calendario y el coach.
 */
type Entry = [label: string, name: string, sets: number, reps: number, muscle?: string];
type Day = { key: TemplateKey; title: string; main: Entry[]; circuit: Entry[] };
export const MAIN_BLOCK = "Parte principal", CIRCUIT_BLOCK = "Circuito final";
const PLAN: { name: string; goal: string; days: Day[] } = {
  name: "Plan Weider masculino 3° (4 días)", goal: "Estético",
  days: [
    { key: "push", title: "Pecho y hombros", main: [["Press pecho plano barra", "Press banca", 3, 8], ["Fondo en paralelas", "Fondos en paralelas", 3, 8], ["Pecho apertura polea", "Aperturas en polea", 3, 8], ["Press inclinado mancuerna", "Press inclinado con mancuernas", 3, 8], ["Vuelo lateral", "Elevaciones laterales", 3, 8]], circuit: [["Calambres", "Calambres", 4, 12, "Abdomen"]] },
    { key: "pull", title: "Espalda", main: [["Dorsalera al pecho", "Jalón al pecho", 3, 8], ["Remo con barra", "Remo con barra", 3, 8], ["Remo bajo polea", "Remo en polea baja", 3, 10], ["Remo mancuerna a un brazo", "Remo con mancuerna", 3, 10], ["Vuelo posterior", "Pájaros con mancuernas", 3, 12]], circuit: [["Elevación de piernas", "Elevación de piernas", 4, 12]] },
    { key: "legs", title: "Piernas", main: [["Sentadilla con barra", "Sentadilla", 3, 8], ["Prensa 45", "Prensa", 3, 10], ["Sillón de cuádriceps", "Sillón de cuádriceps", 3, 12], ["Camilla femoral", "Curl femoral acostado", 3, 10], ["Gemelos de pie", "Gemelos de pie", 4, 15]], circuit: [["Calambres", "Calambres", 4, 12, "Abdomen"]] },
    { key: "full", title: "Brazos", main: [["Curl bíceps barra", "Curl de bíceps con barra", 3, 8], ["Curl martillo", "Curl martillo", 3, 10], ["Tríceps polea soga", "Extensión de tríceps con cuerda", 3, 10], ["Press francés", "Press francés", 3, 8], ["Press militar", "Press militar", 3, 8]], circuit: [["Elevación de piernas", "Elevación de piernas", 4, 12]] },
  ],
};

export type GymPlan = { name: string; goal: string; days: Routine[]; /** Último peso usado por ejercicio. */ last: Map<string, number> };

/** Deja el plan del gimnasio en la cuenta. Reemplaza las rutinas que hubiera; el historial no se toca. */
export async function loadGymPlan(): Promise<void> {
  const uid = await ensureAuth(), rows = [];
  for (const day of PLAN.days) { // de a uno: "Calambres" se crea una sola vez
    const entries = [...day.main.map((e) => ({ e, block: MAIN_BLOCK })), ...day.circuit.map((e) => ({ e, block: CIRCUIT_BLOCK }))];
    const resolved = await resolveExercises(entries.map(({ e }): ParsedRoutineItem => ({ name: e[1], sets: e[2], reps: e[3], weightKg: null, known: true, muscle: e[4] })), day.key);
    rows.push({ user_id: uid, key: day.key, title: day.title, updated_at: new Date().toISOString(),
      items: resolved.map((item, i) => ({ ...item, weightKg: item.modality === "calisthenics" ? 0 : null, gym: { plan: PLAN.name, goal: PLAN.goal, label: entries[i].e[0], block: entries[i].block } })) });
  }
  const { error } = await supabase.from("user_routines").upsert(rows);
  if (error) throw new Error(error.message);
  await setPrefs({ plan: { mon: "push", tue: "pull", wed: null, thu: "legs", fri: "full", sat: null, sun: null } });
}

export async function getGymPlan(): Promise<GymPlan | null> {
  const [days, previous] = await Promise.all([Promise.all(ROUTINE_KEYS.map(getRoutine)), loadPrevious("")]);
  const mine = days.filter((d) => d.items.some((i) => i.gym)), meta = mine[0]?.items.find((i) => i.gym)?.gym;
  return meta ? { name: meta.plan, goal: meta.goal, days: mine, last: new Map([...previous].map(([id, p]) => [id, p.weightKg])) } : null;
}

/** El socio corrige el peso desde la rutina, como en la app del gimnasio. */
export async function setPlanWeight(day: Routine, exerciseId: string, weightKg: number): Promise<RoutineItem[]> {
  if (!Number.isFinite(weightKg) || weightKg < 0 || weightKg > 1000) throw new Error("Revisá el peso.");
  const items = day.items.map((i) => i.exerciseId === exerciseId ? { ...i, weightKg } : i);
  const { error } = await supabase.from("user_routines").update({ items, updated_at: new Date().toISOString() }).eq("user_id", await ensureAuth()).eq("key", day.key);
  if (error) throw new Error("No se pudo guardar el peso.");
  return items;
}
