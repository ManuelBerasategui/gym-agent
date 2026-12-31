import { nowDate } from "@/lib/clock";
import { supabase } from "@/lib/supabase";
import { ensureAuth } from "@/lib/gym";
import { getPrefs, setPrefs, TEMPLATES } from "@/lib/plan";
import { wordsToDigits } from "@/lib/voice";
import { findTodaySession, startSession } from "@/lib/plan";
import { loadSession } from "@/lib/gym";
import type { DayKey, ParsedRoutineItem, Routine, RoutineItem, Session, TemplateKey } from "@/types/gym";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const ROUTINE_KEYS: TemplateKey[] = ["push", "pull", "legs", "full"];
const DAYS: DayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
export const DAY_NAMES: Record<DayKey, string> = { mon: "lunes", tue: "martes", wed: "miércoles", thu: "jueves", fri: "viernes", sat: "sábado", sun: "domingo" };

const FULL_BODY_VARIANTS = [
  ["Sentadilla", "Press banca", "Jalón al pecho", "Press militar", "Curl femoral", "Curl de bíceps"],
  ["Prensa", "Press inclinado con mancuernas", "Remo sentado", "Elevaciones laterales", "Peso muerto rumano", "Tríceps en polea"],
  ["Sentadilla", "Press de pecho en máquina", "Remo con mancuerna", "Press de hombros en máquina", "Hip thrust", "Curl martillo"],
];

/** Base de ejercicios para alternar sesiones full body sin repetir siempre la misma selección. */
export async function recommendedFullBodyPool(): Promise<ParsedItem[]> {
  const names = [...new Set(FULL_BODY_VARIANTS.flat())];
  const { data, error } = await supabase.from("exercises").select("name,default_sets,default_reps,default_weight_kg").in("name", names);
  if (error) throw new Error(error.message);
  const prefs = await getPrefs();
  const strength = prefs.profile.goal === "strength", endurance = prefs.profile.goal === "endurance";
  const sets = (prefs.profile.daysPerWeek ?? 3) <= 2 ? 4 : (prefs.profile.daysPerWeek ?? 3) >= 5 ? 2 : 3;
  return names.flatMap((name) => {
    const exercise = (data ?? []).find((row: any) => row.name === name) as any;
    const compound = /(sentadilla|prensa|press|peso muerto|remo|jal[oó]n)/i.test(name);
    const reps = strength ? compound ? 6 : 10 : endurance ? compound ? 12 : 15 : compound ? 10 : 12;
    return exercise ? [{ name, sets, reps, weightKg: Number(exercise.default_weight_kg), known: true }] : [];
  });
}

const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
const argDay = (offset = 0) => DAYS[(new Date(nowDate().toLocaleString("en-US", { timeZone: "America/Argentina/Buenos_Aires" })).getDay() + offset) % 7];

// Nombres comunes que la gente usa para ejercicios del catálogo.
const ALIASES: Record<string, string[]> = {
  "Press banca": ["press plano", "banco plano", "press de banca", "pecho plano", "press banca", "barra con banco plano", "banco horizontal con barra"],
  "Press inclinado con mancuernas": ["press inclinado", "inclinado con mancuernas", "banco inclinado"],
  "Sentadilla": ["sentadilla", "squat", "sentadillas"],
  "Prensa": ["prensa", "prensa 45", "prensa de piernas"],
  "Peso muerto rumano": ["peso muerto rumano", "rumano"],
  "Peso muerto": ["piso muerto", "peso muerto convencional", "deadlift", "peso muerto desde el piso", "levantamiento desde el suelo"],
  "Press inclinado con barra": ["press banca inclinado con barra", "press banca inclinado", "inclinado con barra", "banco inclinado barra", "barra con banco inclinado", "levanté la barra con el banco inclinado"],
  "Flexiones de brazos": ["flexiones", "lagartijas", "push ups"],
  "Dominadas": ["dominadas libres", "pull ups", "barra fija"],
  "Elevación de piernas": ["elevaciones de piernas", "subida de piernas"],
  "Correr": ["trote", "running", "salir a correr"],
  "Bicicleta fija": ["bicicleta", "bici", "ciclismo"],
  "Curl femoral": ["curl femoral", "femoral", "camilla", "isquios"],
  "Elevación de gemelos": ["gemelos", "pantorrillas", "elevacion de talones"],
  "Jalón al pecho": ["jalon al pecho", "jalon", "polea al pecho", "dorsalera"],
  "Remo sentado": ["remo sentado", "remo en polea", "remo bajo"],
  "Remo con mancuerna": ["remo con mancuerna", "serrucho"],
  "Curl de bíceps": ["curl de biceps", "curl biceps", "biceps con barra", "curl"],
  "Curl martillo": ["martillo", "curl martillo"],
  "Tríceps en polea": ["triceps en polea", "triceps polea", "extension de triceps", "triceps"],
  "Press francés": ["press frances", "frances"],
  "Press militar": ["press militar", "militar", "press de hombros"],
  "Elevaciones laterales": ["vuelos laterales", "elevaciones laterales", "laterales"],
  "Pájaros con mancuernas": ["pajaros", "vuelos posteriores"],
  "Dominadas asistidas": ["dominadas", "dominada"],
  "Fondos en máquina": ["fondos en maquina", "fondos asistidos"],
  "Fondos en paralelas": ["fondos", "fondos libres", "dips"],
  // Comunes que no están en el catálogo: si los nombra, se crean con este nombre.
  "Sillón de cuádriceps": ["sillon de cuadriceps", "sillon cuadriceps", "extension de cuadriceps", "extensiones de cuadriceps", "sillon"],
  "Hip thrust": ["hip thrust", "empuje de cadera"],
  "Sentadilla búlgara": ["bulgaras", "bulgara", "sentadilla bulgara"],
  "Abductores": ["abductores", "abductor", "maquina de abductores"],
  "Aductores": ["aductores", "aductor"],
  "Aperturas": ["aperturas", "aperturas con mancuernas", "peck deck", "mariposa"],
  "Estocadas": ["estocadas", "zancadas", "lunges"],
  "Face pull": ["face pull"],
  "Remo con barra": ["remo con barra"],
};

/** Ejercicio entendido de una línea, todavía sin id. */
export type ParsedItem = ParsedRoutineItem;

const STOP = /\b(tengo una rutina para hoy|quiero que la cargues|mi rutina( de [a-z ]+)?( es| seria)?|rutina de [a-z ]+|manana|hoy|el|los|las|la|lunes|martes|miercoles|jueves|viernes|sabado|domingo|hago|hacemos|voy a hacer|vamos con|toca|tengo|series?|repeticiones|repes|reps|veces|de|con|a|al|kilos?|kgs?|y|en|por|x)\b/g;

function catalogName(text: string): string | null {
  const t = plain(text);
  let best: { name: string; len: number } | null = null;
  for (const [name, aliases] of Object.entries(ALIASES))
    for (const a of [plain(name), ...aliases]) if (new RegExp(`(^|\\s)${a}(\\s|$)`).test(t) && (!best || a.length > best.len)) best = { name, len: a.length };
  return best?.name ?? null;
}

/**
 * "Mañana piernas: sentadilla 4x8 con 80, prensa 4 series de 12, camilla 3x12"
 * -> ejercicios con series, repeticiones y peso. No guarda nada.
 */
export function parseRoutine(text: string): ParsedItem[] {
  const pieces = text.split(/\n|;|•|(?:,|\.)(?!\d)|\s-\s/).flatMap((line) => wordsToDigits(line).split(/\s(?:y|despues|luego)\s(?=[a-z])/));
  const out: ParsedItem[] = [];
  for (const raw of pieces) {
    const p = raw.replace(/^[^:]*:/, (m) => (/\d/.test(m) ? m : " ")).trim(); // saca encabezados tipo "piernas:"
    if (!p) continue;
    const sr = p.match(/(\d+)\s*(?:series?\s*)?(?:x|×|por|de)\s*(\d+)/) ?? p.match(/(\d+)\s*series?.*?(\d+)\s*(?:repeticiones|repes|reps)/);
    const onlySets = !sr ? p.match(/(\d+)\s*series?/) : null;
    const kg = p.match(/(\d+(?:\.\d+)?)\s*(?:kilos?|kgs?)\b/) ?? p.match(/\b(?:con|a)\s+(\d+(?:\.\d+)?)\b(?!\s*(?:x|por|series?|repeticiones|repes|reps))/);
    const known = catalogName(p);
    if (!sr && !onlySets && !known) continue; // ni números ni ejercicio conocido: es charla o encabezado
    let name = known;
    if (!name) {
      const words = p.replace(/\d+(?:\.\d+)?/g, " ").replace(/[x×:()]/g, " ").replace(STOP, " ").replace(/\s+/g, " ").trim();
      if (words.length < 3) continue;
      name = words[0].toUpperCase() + words.slice(1);
    }
    const cardio = ["Correr", "Bicicleta fija"].includes(name ?? "");
    const duration = cardio ? p.match(/(\d+)\s*(?:minutos?|mins?)\b/) : null;
    const sets = cardio ? 1 : sr ? +sr[1] : onlySets ? +onlySets[1] : 3;
    const reps = cardio ? (duration ? +duration[1] : 20) : sr ? +sr[2] : 10;
    if (sets < 1 || sets > 12 || reps < 1 || reps > 100) continue;
    out.push({ name: name.slice(0, 60), sets, reps, weightKg: kg ? +kg[1] : null, known: Boolean(known) });
  }
  // un mismo ejercicio dicho dos veces: queda el último
  return out.filter((it, i) => out.findLastIndex((o) => plain(o.name) === plain(it.name)) === i);
}

/** Qué grupo es por lo que dijo ("piernas", "espalda") o por los ejercicios. null si no se puede saber. */
export function detectGroup(text: string, items: ParsedItem[] = []): TemplateKey | null {
  const t = plain(text);
  if (/(cuerpo completo|full ?body|todo el cuerpo)/.test(t)) return "full";
  if (/(pierna|cuadriceps|gluteo|tren inferior)/.test(t)) return "legs";
  if (/(espalda|dorsal|biceps|tiron)/.test(t)) return "pull";
  if (/(pecho|hombro|triceps|empuje)/.test(t)) return "push";
  const votes: Record<TemplateKey, number> = { push: 0, pull: 0, legs: 0, full: 0 };
  const extra: Record<string, TemplateKey> = { "Sillón de cuádriceps": "legs", "Hip thrust": "legs", "Sentadilla búlgara": "legs", "Abductores": "legs", "Aductores": "legs", "Estocadas": "legs", "Aperturas": "push", "Face pull": "pull", "Remo con barra": "pull", "Fondos en paralelas": "push" };
  for (const it of items) {
    for (const k of ["push", "pull", "legs"] as TemplateKey[]) if (TEMPLATES[k].exercises.includes(it.name)) votes[k]++;
    if (extra[it.name]) votes[extra[it.name]]++;
  }
  const best = (Object.entries(votes) as [TemplateKey, number][]).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : null;
}

/** Días que nombró: "mañana", "hoy", "los martes y jueves". */
export function detectDays(text: string): DayKey[] {
  const t = plain(text), days = new Set<DayKey>();
  if (/\bmanana\b/.test(t) && !/\bpor la manana\b/.test(t)) days.add(argDay(1));
  if (/\bhoy\b/.test(t)) days.add(argDay(0));
  const names: [RegExp, DayKey][] = [[/\blunes\b/, "mon"], [/\bmartes\b/, "tue"], [/\bmiercoles\b/, "wed"], [/\bjueves\b/, "thu"], [/\bviernes\b/, "fri"], [/\bsabados?\b/, "sat"], [/\bdomingos?\b/, "sun"]];
  for (const [re, d] of names) if (re.test(t)) days.add(d);
  return [...days];
}

/** Rutina guardada del usuario o, si no tiene, la de ejemplo con los valores del catálogo. */
export async function getRoutine(key: TemplateKey): Promise<Routine> {
  const uid = await ensureAuth();
  const [{ data: own }, prefs] = await Promise.all([
    supabase.from("user_routines").select("*").eq("user_id", uid).eq("key", key).maybeSingle(),
    getPrefs(),
  ]);
  const days = DAYS.filter((d) => prefs.plan[d] === key);
  if (own) {
    const pool = own.items as RoutineItem[];
    const weekday = new Date(nowDate().toLocaleString("en-US", { timeZone: "America/Argentina/Buenos_Aires" })).getDay();
    const variantNames = key === "full" ? FULL_BODY_VARIANTS[weekday % FULL_BODY_VARIANTS.length] : null;
    const items = variantNames && variantNames.every((name) => pool.some((item) => item.name === name))
      ? variantNames.map((name) => pool.find((item) => item.name === name)!) : pool;
    const { data: exerciseRows } = await supabase.from("exercises").select("id,modality,equipment").in("id", items.map((item) => item.exerciseId));
    const metadata = new Map((exerciseRows ?? []).map((exercise: any) => [exercise.id, exercise]));
    return { key, title: key === "full" && !pool.some((item) => item.gym) ? "Full body" : own.title, items: items.map((item) => ({ ...item, modality: item.modality ?? metadata.get(item.exerciseId)?.modality ?? "weights", equipment: item.equipment ?? metadata.get(item.exerciseId)?.equipment })), custom: true, days };
  }
  const { data: exs } = await supabase.from("exercises").select("*").in("name", TEMPLATES[key].exercises);
  const items = TEMPLATES[key].exercises.map((n) => (exs ?? []).find((e: any) => e.name === n)).filter(Boolean)
    .map((e: any) => ({ exerciseId: e.id, name: e.name, sets: e.default_sets, reps: e.default_reps, weightKg: Number(e.default_weight_kg), modality: e.modality ?? "weights", equipment: e.equipment }));
  return { key, title: TEMPLATES[key].title, items, custom: false, days };
}

/** Título de cada rutina para la semana y el calendario: el del gimnasio, si vino de ahí. */
export async function routineTitles(): Promise<Record<TemplateKey, string>> {
  const { data } = await supabase.from("user_routines").select("key,title,items").eq("user_id", await ensureAuth());
  const own = (data ?? []).filter((r: any) => (r.items as RoutineItem[]).some((i) => i.gym)).map((r: any) => [r.key, r.title]);
  return { ...Object.fromEntries(ROUTINE_KEYS.map((k) => [k, TEMPLATES[k].title])), ...Object.fromEntries(own) } as Record<TemplateKey, string>;
}

export async function getRoutines(): Promise<Routine[]> {
  return Promise.all(ROUTINE_KEYS.map(getRoutine));
}

/** Busca cada ejercicio en el catálogo; los que no existen se crean como ejercicios propios del usuario. */
export async function resolveExercises(items: ParsedItem[], key: TemplateKey): Promise<RoutineItem[]> {
  const uid = await ensureAuth();
  const { data: exs, error } = await supabase.from("exercises").select("id, name, aliases, modality, equipment");
  if (error) throw new Error(error.message);
  const find = (n: string) => (exs ?? []).find((e: any) => plain(e.name) === plain(n) || (e.aliases ?? []).some((alias: string) => plain(alias) === plain(n)));
  const missing = items.filter((i) => !find(i.name));
  if (missing.length) {
    const muscle = { push: "Pecho", pull: "Espalda", legs: "Piernas", full: "Cuerpo completo" }[key];
    const { data: added, error: e } = await supabase.from("exercises").insert(missing.map((m) => ({
      name: m.name, owner: uid, muscle_group: m.muscle ?? muscle, swap_group: `propio_${plain(m.name).replace(/\W+/g, "_")}`,
      default_sets: m.sets, default_reps: m.reps, default_weight_kg: m.weightKg ?? 0, rest_seconds: 90,
    }))).select("id, name, aliases, modality, equipment");
    if (e) throw new Error(e.message);
    exs?.push(...(added ?? []));
  }
  return items.map((i) => ({ exerciseId: find(i.name)!.id, name: find(i.name)!.name, sets: i.sets, reps: i.reps, weightKg: i.weightKg, modality: find(i.name)!.modality ?? "weights", equipment: find(i.name)!.equipment }));
}

/**
 * Guarda la rutina de un grupo y, si se nombraron días, la asigna a esos días del plan.
 * Devuelve la rutina como quedó (con todos los días en que toca).
 */
export async function saveRoutine(key: TemplateKey, items: ParsedItem[], days: DayKey[] = [], title?: string): Promise<Routine> {
  if (!items.length) throw new Error("No encontré ejercicios en la rutina.");
  const uid = await ensureAuth();
  const [resolved, { data: before }] = await Promise.all([resolveExercises(items, key), supabase.from("user_routines").select("title,items").eq("user_id", uid).eq("key", key).maybeSingle()]);
  // Editar una rutina del gimnasio no le saca el nombre del plan ni los bloques.
  const old = (before?.items ?? []) as RoutineItem[], fromGym = old.some((i) => i.gym);
  if (fromGym) for (const item of resolved) { const gym = old.find((i) => i.exerciseId === item.exerciseId)?.gym; if (gym) item.gym = gym; }
  title ??= fromGym && resolved.some((i) => i.gym) ? before!.title : undefined;
  const { error } = await supabase.from("user_routines").upsert({ user_id: uid, key, title: (title ?? TEMPLATES[key].title).slice(0, 60), items: resolved, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  if (days.length) await setPrefs({ plan: Object.fromEntries(days.map((d) => [d, key])) as Partial<Record<DayKey, TemplateKey>> });
  return getRoutine(key);
}

/** Texto para mostrar una rutina: "Sentadilla 4×8 · 80 kg". */
export function routineLine(i: RoutineItem): string {
  if (i.modality === "cardio") return `${i.name} · ${i.reps} min`;
  if (i.modality === "calisthenics") return `${i.name} ${i.sets}×${i.reps} · peso corporal`;
  return `${i.name} ${i.sets}×${i.reps}${i.weightKg ? ` · ${String(i.weightKg).replace(".", ",")} kg` : ""}`;
}

/** "los martes y viernes" / "mañana (martes)". */
export function daysLabel(days: DayKey[]): string {
  if (!days.length) return "ningún día todavía";
  const names = days.map((d) => (d === "sat" || d === "sun" ? `${DAY_NAMES[d]}s` : DAY_NAMES[d]));
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} y ${names.at(-1)}`;
  return `los ${list}`;
}

/** Deja la rutina como el entrenamiento de hoy. Lo que ya tiene series hechas se conserva. */
export async function routineToToday(key: TemplateKey): Promise<Session> {
  const existing = await findTodaySession();
  if (!existing) return startSession(key);
  const uid = await ensureAuth();
  const routine = await getRoutine(key);
  const done = existing.exercises.filter((e) => e.sets.length);
  const drop = existing.exercises.filter((e) => !e.sets.length).map((e) => e.id);
  if (drop.length) await supabase.from("session_exercises").delete().in("id", drop);
  const rows = routine.items.filter((it) => !done.some((d) => d.exercise.id === it.exerciseId)).map((it, i) => ({
    session_id: existing.id, user_id: uid, exercise_id: it.exerciseId, position: done.length + i + 1,
    target_sets: it.sets, target_reps: it.reps, target_weight_kg: it.weightKg ?? 0, rest_seconds: 90,
  }));
  if (rows.length) { const { error } = await supabase.from("session_exercises").insert(rows); if (error) throw new Error(error.message); }
  await supabase.from("sessions").update({ title: routine.title }).eq("id", existing.id);
  return loadSession(existing.id);
}

export { argDay };
