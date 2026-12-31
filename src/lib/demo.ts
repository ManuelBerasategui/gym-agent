import { supabase } from "@/lib/supabase";
import { ensureAuth } from "@/lib/gym";
import { getPrefs, TEMPLATES } from "@/lib/plan";
import { estimateMeal } from "@/lib/food";
import type { DayKey } from "@/types/gym";

/* eslint-disable @typescript-eslint/no-explicit-any */
const DAYS: DayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export const demoRequested = () => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("demo") === "1";

/** Abriendo la app con ?demo=1: carga 4 semanas de entrenamientos DE EJEMPLO solo para este usuario. */
export async function loadDemoHistory(): Promise<void> {
  const uid = await ensureAuth();
  await loadDemoMeals(uid);
  const prefs = await getPrefs();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const { data: past, error: pastError } = await supabase.from("sessions").select("id").eq("user_id", uid).lt("session_date", today).limit(1);
  if (pastError) throw new Error(pastError.message);
  if (past?.length) return;
  const { data: exs, error } = await supabase.from("exercises").select("*");
  if (error || !exs) throw new Error("No se pudo cargar la demo");
  const sessions: any[] = [], items: any[] = [], sets: any[] = [];
  for (let ago = 28; ago >= 1; ago--) {
    const day = new Date(`${today}T18:00:00-03:00`);
    day.setUTCDate(day.getUTCDate() - ago);
    const key = prefs.plan[DAYS[day.getUTCDay()]];
    if (!key || ago === 10 || ago === 17) continue; // un par de faltas, como en la vida real
    const sid = crypto.randomUUID(), week = Math.floor((28 - ago) / 7);
    sessions.push({ id: sid, user_id: uid, title: TEMPLATES[key].title, session_date: day.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }),
      status: "finished", started_at: day.toISOString(), finished_at: new Date(+day + 55 * 60000).toISOString() });
    let minute = 2;
    TEMPLATES[key].exercises.forEach((name, i) => {
      const e = exs.find((x: any) => x.name === name);
      if (!e) return;
      const iid = crypto.randomUUID(), base = Number(e.default_weight_kg), inc = base >= 20 ? 2.5 : base >= 8 ? 1 : 0.5;
      const weight = Math.max(inc, base + (week - 2) * inc);
      items.push({ id: iid, session_id: sid, user_id: uid, exercise_id: e.id, position: i + 1, target_sets: e.default_sets, target_reps: e.default_reps, target_weight_kg: weight, rest_seconds: e.rest_seconds });
      for (let n = 1; n <= e.default_sets; n++) sets.push({ session_exercise_id: iid, user_id: uid, set_number: n, reps: e.default_reps, weight_kg: weight,
        rest_seconds: e.rest_seconds, feel: n === e.default_sets ? "ok" : "easy", created_at: new Date(+day + (minute += 3) * 60000).toISOString() });
    });
  }
  if (!sessions.length) return;
  for (const [table, rows] of [["sessions", sessions], ["session_exercises", items], ["sets", sets]] as const) {
    const { error: e } = await supabase.from(table).insert(rows);
    if (e) { await supabase.from("sessions").delete().in("id", sessions.map((s) => s.id)); throw new Error(e.message); }
  }
}

const DEMO_MEALS = [
  ["cafe con leche y 2 tostadas", "milanesa con pure", "pollo con ensalada"], ["yogur y banana", "fideos con carne", "2 empanadas"],
  ["avena con leche", "pollo con arroz", "tortilla de papa y ensalada"], ["cafe con leche y 2 medialunas", "guiso de lentejas", "pescado con pure"],
  ["2 huevos y 2 tostadas", "asado y ensalada", "tarta de verdura"], ["yogur y manzana", "ravioles", "bife con ensalada"],
  ["cafe con leche y 2 tostadas", "arroz con atun", "3 porciones de pizza"],
];
/** Una semana de comidas DE EJEMPLO, solo para este usuario y si no tiene comidas anteriores. */
export async function loadDemoMeals(uid: string): Promise<void> {
  const ymd = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const { data: past, error } = await supabase.from("food_meals").select("id").eq("user_id", uid).lt("food_date", ymd(new Date())).limit(1);
  if (error) throw new Error(error.message);
  if (past?.length) return;
  const rows = DEMO_MEALS.flatMap((meals, i) => meals.map((text, m) => {
    const at = new Date(Date.now() - (i + 1) * 86400000), date = ymd(at), d = estimateMeal(text);
    return { user_id: uid, food_date: date, created_at: new Date(`${date}T${["08", "13", "21"][m]}:00:00-03:00`).toISOString(), name: d.name, items: d.items,
      calories_kcal: d.nutrients.caloriesKcal, protein_g: d.nutrients.proteinG, carbohydrates_g: d.nutrients.carbohydratesG, fat_g: d.nutrients.fatG };
  }));
  const { error: e } = await supabase.from("food_meals").insert(rows);
  if (e) throw new Error(e.message);
}
