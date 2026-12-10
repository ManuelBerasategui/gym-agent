import { supabase } from "@/lib/supabase";
import { ensureAuth } from "@/lib/gym";
import { findTodaySession, getDailyBrief, getPrefs, TEMPLATES } from "@/lib/plan";
import { parseVoice } from "@/lib/voice";
import type { AgentBoot, CalendarDay, DayKey, HistoryDay, Session, VoiceIntent } from "@/types/gym";

/* eslint-disable @typescript-eslint/no-explicit-any */

const DAYS: DayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const ymd = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });

/** Registro de lo que hizo el usuario cada día (últimos N días). */
export async function getHistory(days = 60): Promise<HistoryDay[]> {
  await ensureAuth();
  const since = ymd(new Date(Date.now() - days * 86400000));
  const { data, error } = await supabase
    .from("sessions")
    .select("session_date, title, status, session_exercises(sets(reps, weight_kg))")
    .gte("session_date", since)
    .order("session_date", { ascending: false });
  if (error) throw new Error(error.message);
  const byDate = new Map<string, HistoryDay>();
  for (const s of (data ?? []) as any[]) {
    const sets = (s.session_exercises as any[]).flatMap((e) => e.sets as any[]);
    if (sets.length === 0) continue;
    const prev = byDate.get(s.session_date);
    const volume = sets.reduce((v, x) => v + Number(x.weight_kg) * x.reps, 0);
    byDate.set(s.session_date, {
      date: s.session_date, title: prev?.title ?? s.title,
      sets: (prev?.sets ?? 0) + sets.length, volumeKg: Math.round((prev?.volumeKg ?? 0) + volume),
      finished: (prev?.finished ?? false) || s.status === "finished",
    });
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}

/** Días consecutivos entrenando (cuenta desde hoy o ayer). */
export function computeStreak(history: HistoryDay[]): number {
  const dates = new Set(history.map((h) => h.date));
  let day = new Date();
  if (!dates.has(ymd(day))) day = new Date(Date.now() - 86400000);
  let n = 0;
  while (dates.has(ymd(day))) { n++; day = new Date(day.getTime() - 86400000); }
  return n;
}

/** Vista calendario de un mes: qué tocaba (plan) y qué hizo. month: 1-12. */
export async function getCalendar(year: number, month: number): Promise<CalendarDay[]> {
  const [prefs, history] = await Promise.all([getPrefs(), getHistory(120)]);
  const done = new Map(history.map((h) => [h.date, h]));
  const today = ymd(new Date());
  const last = new Date(year, month, 0).getDate();
  return Array.from({ length: last }, (_, i) => {
    const date = `${year}-${String(month).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`;
    const dow = DAYS[new Date(year, month - 1, i + 1).getDay()];
    const planned = prefs.plan[dow] ?? null;
    return { date, planned, plannedTitle: planned ? TEMPLATES[planned].title : null, done: done.get(date) ?? null, isToday: date === today };
  });
}

/** Una sola llamada para armar la pantalla principal: plan, propuesta de hoy, sesión y racha. */
export async function bootAgent(): Promise<AgentBoot> {
  const [prefs, session, history] = await Promise.all([getPrefs(), findTodaySession(), getHistory(30)]);
  const brief = await getDailyBrief();
  const today = ymd(new Date());
  const weekStart = new Date(Date.now() - ((new Date().getDay() + 6) % 7) * 86400000);
  const weekDone = history.filter((h) => h.date >= ymd(weekStart)).length;
  const weekPlanned = Object.values(prefs.plan).filter(Boolean).length;
  const doneToday = history.some((h) => h.date === today && h.finished);
  if (doneToday) {
    brief.headline = "Hoy ya entrenaste. Buen laburo, descansá.";
    brief.notificationBody = brief.headline;
  }
  return { prefs, brief, session, streakDays: computeStreak(history), weekDone, weekPlanned, doneToday };
}

/** Interpreta cualquier frase hablada: registrar series, "máquina ocupada" o "terminé". */
export function interpretVoice(transcript: string, session: Session, currentExerciseId?: string): VoiceIntent {
  const t = transcript.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/(maquina|aparato).*(ocupad)|ocupad[ao]|hay gente/.test(t)) return { type: "busy_machine" };
  if (/(termine|terminamos|listo por hoy|cerrar|fin del entreno|ya esta)/.test(t) && !/\d|series|serie/.test(t)) return { type: "finish" };
  const entry = parseVoice(transcript, session, currentExerciseId);
  if (entry.sessionExerciseId && entry.reps !== null) return { type: "log", entry };
  return entry.exerciseName || entry.reps !== null || entry.weightKg !== null ? { type: "log", entry } : { type: "unknown" };
}
