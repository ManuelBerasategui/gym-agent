import { nowDate } from "@/lib/clock";
import { isExerciseDone, isOpenSession } from "@/lib/adaptive";
import { ensureAuth } from "@/lib/gym";
import { isRaisedSet, progressionFor, type Progression, type WorkDay } from "@/lib/progression";
import { supabase } from "@/lib/supabase";
import type { RoutineItem, Session, SessionExercise } from "@/types/gym";

/* eslint-disable @typescript-eslint/no-explicit-any */
const today = () => nowDate().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
const DAYS = 120;
export type ExerciseHistory = { exerciseId: string; name: string; modality: string | null; equipment: string | null; targetReps: number; days: WorkDay[] };

/** Lo hecho en cada ejercicio antes de hoy, sin entradas en calor ni series con datos supuestos. */
export async function workHistory(exerciseIds?: string[]): Promise<Map<string, ExerciseHistory>> {
  const uid = await ensureAuth();
  const from = new Date(nowDate().getTime() - DAYS * 864e5).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const { data, error } = await supabase.from("sessions")
    .select("session_date, session_exercises(exercise_id, target_reps, exercise:exercises(name, modality, equipment), sets(reps, weight_kg, feel, is_warmup, is_estimated))")
    .eq("user_id", uid).gte("session_date", from).lt("session_date", today()).order("session_date", { ascending: false });
  if (error) throw new Error(error.message);
  const map = new Map<string, ExerciseHistory>();
  for (const s of (data ?? []) as any[]) for (const row of s.session_exercises ?? []) {
    if (!row.exercise || (exerciseIds && !exerciseIds.includes(row.exercise_id))) continue;
    const sets = (row.sets ?? []).filter((x: any) => !x.is_warmup && !x.is_estimated).map((x: any) => ({ reps: x.reps, weightKg: Number(x.weight_kg), feel: x.feel }));
    if (!sets.length) continue;
    const entry: ExerciseHistory = map.get(row.exercise_id) ?? { exerciseId: row.exercise_id, name: row.exercise.name, modality: row.exercise.modality, equipment: row.exercise.equipment, targetReps: row.target_reps, days: [] };
    const day = entry.days.find((d) => d.date === s.session_date);
    if (day) day.sets.push(...sets); else entry.days.push({ date: s.session_date, sets });
    map.set(row.exercise_id, entry);
  }
  return map;
}

/** Sin repeticiones planeadas de verdad, el objetivo es lo que viene haciendo (entre 8 y 12). */
const usualReps = (h: ExerciseHistory) => Math.min(12, Math.max(8, Math.min(...h.days.slice(0, 2).flatMap((d) => d.sets.map((s) => s.reps)))));

export type DayProposals = { /** "hoy": son de su rutina de hoy. "usual": no hay rutina, son los que más repite. */ from: "today" | "usual"; items: Progression[] };

/** Todas las propuestas de peso y repeticiones para hoy. No cambia nada. */
export async function getDayProposals(items: RoutineItem[], session: Session | null): Promise<DayProposals> {
  const history = await workHistory();
  const open = isOpenSession(session);
  const planned = session && !open ? session.exercises.filter((e) => !isExerciseDone(e)).map((e) => ({ id: e.exercise.id, sets: e.targetSets, reps: items.find((i) => i.exerciseId === e.exercise.id)?.reps ?? e.exercise.defaultReps }))
    : open ? [] : items.map((i) => ({ id: i.exerciseId, sets: i.sets, reps: i.reps }));
  const list = planned.length ? planned
    : [...history.values()].filter((h) => h.days.length >= 2).sort((a, b) => b.days.length - a.days.length || b.days[0].date.localeCompare(a.days[0].date)).slice(0, 8)
      .map((h) => ({ id: h.exerciseId, sets: h.days[0].sets.length, reps: usualReps(h) }));
  const found = list.flatMap(({ id, sets, reps }) => {
    const h = history.get(id), done = session?.exercises.find((e) => e.exercise.id === id)?.sets.length;
    const p = h && !done ? progressionFor({ ...h, sets, reps }) : null;
    return p ? [p] : [];
  });
  return { from: planned.length ? "today" : "usual", items: found.slice(0, planned.length ? 8 : 4) };
}

// Lo que decidió con las propuestas de hoy. Queda en el celular con el que entrena y se borra solo al otro día.
type Choices = { date: string; seen: boolean; accepted: Progression[] };
const KEY = "gym-agent-day-proposals";
function read(): Choices {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as Choices | null;
    if (saved?.date === today()) return saved;
  } catch { /* se arranca de cero */ }
  return { date: today(), seen: false, accepted: [] };
}
const write = (c: Choices) => { try { window.localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* vale en esta pantalla */ } };
export const proposalsSeen = () => read().seen;
export const markProposalsSeen = () => write({ ...read(), seen: true });
export const acceptedToday = () => read().accepted;
export function toggleAccepted(p: Progression): Progression[] {
  const c = read(), on = c.accepted.some((x) => x.exerciseId === p.exerciseId);
  const accepted = on ? c.accepted.filter((x) => x.exerciseId !== p.exerciseId) : [...c.accepted, p];
  write({ ...c, accepted });
  return accepted;
}

/** Con cuánto va la próxima serie según lo que aceptó hoy. null = lo que ya tenía el ejercicio. */
export function acceptedSet(e: SessionExercise): { weightKg?: number; reps?: number; raised: boolean } | null {
  const p = typeof window === "undefined" ? undefined : acceptedToday().find((x) => x.exerciseId === e.exercise.id);
  if (!p) return null;
  const n = e.sets.length + 1, raised = isRaisedSet(p, n);
  if (raised) return p.kind === "weight" ? { weightKg: p.to, raised } : { reps: p.to, raised };
  // Después de la serie más pesada se vuelve al peso de siempre.
  return p.kind === "weight" && e.sets.at(-1)?.weightKg === p.to ? { weightKg: p.from, raised } : null;
}

/** Una frase para cuando elige el ejercicio: qué probar hoy según lo que viene haciendo. */
export async function exerciseTip(e: SessionExercise): Promise<string> {
  if (e.exercise.modality === "cardio" || !e.previous) return "";
  try {
    const h = (await workHistory([e.exercise.id])).get(e.exercise.id);
    const p = h && progressionFor({ ...h, sets: e.targetSets || h.days[0].sets.length, reps: usualReps(h) });
    return p ? ` ${p.reason} ${p.message.replace(`En ${p.name}, hacé`, "Hoy probá").replace(`En ${p.name}, llegá`, "Hoy tratá de llegar").replace(`En ${p.name}, seguí`, "Hoy seguí")}` : "";
  } catch { return ""; }
}
