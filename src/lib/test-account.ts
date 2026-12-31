import { clearConversation } from "@/lib/chat-store";
import { dayOffset, realDate } from "@/lib/clock";
import { loadDemoMeals } from "@/lib/demo";
import { ensureAuth } from "@/lib/gym";
import { saveProfile, setPrefs, TEMPLATES } from "@/lib/plan";
import { saveRoutine } from "@/lib/routines";
import { dayOf, shiftDate } from "@/lib/schedule-model";
import { supabase } from "@/lib/supabase";
import type { DayKey, TemplateKey } from "@/types/gym";

/* eslint-disable @typescript-eslint/no-explicit-any */
// Cuenta de pruebas: la marca viaja con la cuenta, así vale también en la app del ícono. Solo toca datos propios.

/** Abriendo la app con ?pruebas=1, la cuenta que se cree queda marcada como de pruebas. */
export const testAccountRequested = () => { try { return new URLSearchParams(window.location.search).get("pruebas") === "1"; } catch { return false; } };

export async function isTestAccount(): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.user_metadata?.tester === true;
}

export const HISTORY_DAYS = 100;
type Activity = "calisthenics" | "cardio" | "bike_fixed";
/** La semana arranca hoy, para que siempre haya propuestas de musculación al terminar de cargar. */
const WEEK: (TemplateKey | Activity | null)[] = ["push", "calisthenics", "pull", "cardio", "legs", "bike_fixed", null];
const isActivity = (x: string): x is Activity => ["calisthenics", "cardio", "bike_fixed"].includes(x);

/** Cómo le fue en las últimas tres veces: de eso dependen las propuestas. */
type Ending = "ready" | "tried" | "stuck" | "hard";
const ENDINGS: Record<string, Ending> = {
  "Press inclinado con mancuernas": "tried", "Press militar": "stuck", "Elevaciones laterales": "hard",
  "Remo sentado": "tried", "Pájaros con mancuernas": "hard", "Prensa": "tried", "Curl femoral": "stuck",
};
const BODY: [string, number, number, number][] = [["Flexiones de brazos", 3, 10, 18], ["Dominadas", 3, 3, 8], ["Elevación de piernas", 3, 8, 14], ["Plancha", 3, 30, 60]];
const stepOf = (kg: number) => kg >= 20 ? 2.5 : 1;

export type SeedSet = { reps: number; weight_kg: number; feel: "easy" | "ok" | "hard"; duration_seconds?: number; distance_km?: number };
export type SeedDay = { date: string; title: string; exercises: { name: string; sets: SeedSet[] }[] };
type Catalog = Map<string, { default_sets: number; default_reps: number; default_weight_kg: number | string }>;

/** 100 días inventados pero creíbles: sube de a poco, falta algunas veces y termina con situaciones distintas. Siempre da lo mismo. */
export function buildHistory(today: string, catalog: Catalog): SeedDay[] {
  const planned = Array.from({ length: HISTORY_DAYS }, (_, i) => HISTORY_DAYS - i)
    .map((ago) => ({ ago, date: shiftDate(today, -ago), what: WEEK[(7 - ago % 7) % 7] }))
    .filter((d): d is typeof d & { what: TemplateKey | Activity } => Boolean(d.what) && ![26, 45, 46, 68, 87].includes(d.ago));
  return planned.map(({ date, what }) => {
    const same = planned.filter((d) => d.what === what), nth = same.findIndex((d) => d.date === date), left = same.length - 1 - nth;
    const progress = nth / Math.max(1, same.length - 1);
    const grow = (from: number, to: number) => Math.round(from + (to - from) * progress);
    if (what === "calisthenics") return { date, title: "Calistenia", exercises: BODY.map(([name, sets, from, to]) => ({ name,
      // Las últimas tres veces cumple parejo: ahí corresponde proponer más repeticiones.
      sets: Array.from({ length: sets }, (_, i) => ({ reps: left < 3 ? to : Math.max(1, grow(from, to) - i), weight_kg: 0, feel: i === sets - 1 ? "ok" as const : "easy" as const })) })) };
    if (what === "cardio" || what === "bike_fixed") {
      const run = what === "cardio", minutes = run ? grow(18, 35) : grow(25, 45), km = Math.round(minutes / (run ? grow(400, 345) / 60 : 2.6) * 100) / 100;
      return { date, title: run ? "Correr" : "Bicicleta fija", exercises: [{ name: run ? "Correr" : "Bicicleta fija", sets: [{ reps: minutes, weight_kg: 0, feel: "ok", duration_seconds: minutes * 60, distance_km: km }] }] };
    }
    return { date, title: TEMPLATES[what].title, exercises: TEMPLATES[what].exercises.flatMap((name) => {
      const e = catalog.get(name);
      if (!e) return [];
      const goal = e.default_reps, final = Number(e.default_weight_kg), step = stepOf(final), ending = ENDINGS[name] ?? "ready";
      // Un salto cada dos semanas y las últimas tres veces con el mismo peso.
      const weight = Math.max(step, final - Math.ceil(Math.max(0, left - 2) / 2) * step);
      return [{ name, sets: Array.from({ length: e.default_sets }, (_, i): SeedSet => {
        const final3 = left < 3, lastOne = i === e.default_sets - 1;
        if (!final3) return { reps: Math.max(1, goal - (lastOne && nth % 2 === 0 ? 1 : 0)), weight_kg: weight, feel: lastOne ? "ok" : "easy" };
        if (ending === "stuck") return { reps: Math.max(1, goal - 3 - (lastOne ? 1 : 0)), weight_kg: weight, feel: "ok" };
        if (ending === "tried" && left === 0 && i === 1) return { reps: goal, weight_kg: weight + step, feel: "ok" };
        if (ending === "hard" && left === 0 && lastOne) return { reps: goal - 2, weight_kg: weight, feel: "hard" };
        return { reps: goal, weight_kg: weight, feel: lastOne ? "ok" : "easy" };
      }) }];
    }) };
  });
}

const fail = (error: { message: string } | null) => { if (error) throw new Error(`No se pudo cargar la prueba (${error.message.slice(0, 80)}). Probá de nuevo.`); };
async function insert(table: string, rows: any[]) {
  for (let i = 0; i < rows.length; i += 400) fail((await supabase.from(table).insert(rows.slice(i, i + 400))).error);
}

export async function hasTraining(): Promise<boolean> {
  const { data, error } = await supabase.from("sessions").select("id").eq("user_id", await ensureAuth()).limit(1);
  fail(error);
  return Boolean(data?.length);
}

/** Deja la cuenta de pruebas con 100 días de historial. Borra lo que tenía esa cuenta, y nada más que esa. */
export async function loadTestHistory(): Promise<void> {
  if (!await isTestAccount()) throw new Error("Esto solo se puede hacer en una cuenta de pruebas.");
  if (dayOffset()) throw new Error("Primero tocá “Volver a hoy”, arriba.");
  const uid = await ensureAuth(), today = realDate();
  const { data: rows, error } = await supabase.from("exercises").select("id,name,default_sets,default_reps,default_weight_kg,rest_seconds").is("owner", null);
  fail(error);
  const catalog = new Map((rows ?? []).map((e: any) => [e.name as string, e]));
  for (const table of ["sessions", "food_meals", "coach_proposals", "user_routines"]) fail((await supabase.from(table).delete().eq("user_id", uid)).error);

  const sessions: any[] = [], items: any[] = [], sets: any[] = [];
  for (const day of buildHistory(today, catalog)) {
    const id = crypto.randomUUID(), start = Date.parse(`${day.date}T18:00:00-03:00`);
    const cardio = day.exercises.flatMap((e) => e.sets).reduce((n, s) => n + (s.duration_seconds ?? 0), 0);
    let minute = cardio / 60;
    day.exercises.forEach((e, i) => {
      const c = catalog.get(e.name), item = crypto.randomUUID();
      if (!c) return;
      items.push({ id: item, session_id: id, user_id: uid, exercise_id: c.id, position: i + 1, target_sets: e.sets.length, target_reps: e.sets[0].duration_seconds ? e.sets[0].reps : c.default_reps, target_weight_kg: e.sets[0].weight_kg, rest_seconds: c.rest_seconds });
      e.sets.forEach((s, n) => sets.push({ session_exercise_id: item, user_id: uid, set_number: n + 1, rest_seconds: c.rest_seconds, duration_seconds: null, distance_km: null, ...s, created_at: new Date(start + (minute += 3) * 60000).toISOString() }));
    });
    sessions.push({ id, user_id: uid, title: day.title, session_date: day.date, status: "finished", started_at: new Date(start).toISOString(), finished_at: new Date(start + (minute + 2) * 60000).toISOString() });
  }
  await insert("sessions", sessions); await insert("session_exercises", items); await insert("sets", sets);

  const plan = {} as Record<DayKey, TemplateKey | null>, habits: Record<string, { activity: Activity; time: string }> = {};
  for (let i = 0; i < WEEK.length; i++) {
    const day = dayOf(shiftDate(today, i)), what = WEEK[i];
    plan[day] = what && !isActivity(what) ? what : null;
    if (what && isActivity(what)) habits[day] = { activity: what, time: "18:00" };
  }
  await saveProfile({ trainingModes: ["weights", "calisthenics", "cardio"] });
  await setPrefs({ plan, activityHabits: habits as any, trainingOverrides: {}, trainingExtras: {}, trainingExtraItems: {} });
  for (const key of ["push", "pull", "legs"] as TemplateKey[]) await saveRoutine(key, TEMPLATES[key].exercises.flatMap((name) => {
    const e = catalog.get(name);
    return e ? [{ name, sets: e.default_sets, reps: e.default_reps, weightKg: Number(e.default_weight_kg), known: true }] : [];
  }));
  await loadDemoMeals(uid);
  fail((await supabase.auth.updateUser({ data: { coach_tips: null } })).error);
  clearConversation();
  // Lo que ya se había contestado hoy no cuenta para el historial nuevo.
  try { window.localStorage.removeItem("gym-agent-day-proposals"); } catch { /* sin acción */ }
}
