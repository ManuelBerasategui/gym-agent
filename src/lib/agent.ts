import { effortLabel, effortTotals, effortUnit } from "@/lib/effort";
import { nowDate } from "@/lib/clock";
import { supabase } from "@/lib/supabase";
import { ensureAuth } from "@/lib/gym";
import { findTodaySession, getDailyBrief, getPrefs, itemsForDate } from "@/lib/plan";
import { routineTitles } from "@/lib/routines";
import { parseVoice } from "@/lib/voice";
import type { AgentBoot, CalendarDay, DayKey, HistoryDay, HistoryOverview, Session, TemplateKey, UserPrefs, VoiceIntent, WeekDay } from "@/types/gym";
import { dayPlan } from "@/lib/schedule-model";

/* eslint-disable @typescript-eslint/no-explicit-any */

const DAYS: DayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const ymd = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });

/** Registro de lo que hizo el usuario cada día (últimos N días). */
export async function getHistory(days = 60): Promise<HistoryDay[]> {
  await ensureAuth();
  const since = ymd(new Date(nowDate().getTime() - days * 86400000));
  const { data, error } = await supabase
    .from("sessions")
    .select("session_date, title, status, session_exercises(exercise:exercises(name,modality,muscle_group),sets(reps,weight_kg,is_warmup,duration_seconds,distance_km))")
    .gte("session_date", since)
    .order("session_date", { ascending: false });
  if (error) throw new Error(error.message);
  const byDate = new Map<string, HistoryDay>();
  for (const s of (data ?? []) as any[]) {
    const sets = (s.session_exercises as any[]).flatMap((e) => e.sets as any[]).filter((set) => !set.is_warmup);
    if (sets.length === 0) continue;
    const prev = byDate.get(s.session_date);
    const done = (s.session_exercises as any[]).map((e) => ({ exercise: e.exercise ?? { name: "" }, sets: (e.sets as any[]).filter((x) => !x.is_warmup)
      .map((x) => ({ reps: x.reps, weightKg: Number(x.weight_kg), durationSeconds: x.duration_seconds, distanceKm: x.distance_km == null ? null : Number(x.distance_km) })) })).filter((e) => e.sets.length);
    const extra = effortTotals(done), muscles = [...new Set([...(prev?.muscles ?? []), ...done.flatMap((e) => musclesOf(e.exercise.modality === "cardio" ? "Cardio" : e.exercise.muscle_group ?? ""))])];
    const volume = sets.reduce((v, x) => v + Number(x.weight_kg) * x.reps, 0);
    byDate.set(s.session_date, {
      date: s.session_date, title: prev && prev.title !== s.title ? `${prev.title} y ${s.title.toLowerCase()}` : s.title, muscles,
      cardioSeconds: (prev?.cardioSeconds ?? 0) + (extra.cardioSeconds ?? 0), distanceKm: (prev?.distanceKm ?? 0) + (extra.distanceKm ?? 0), bodyReps: (prev?.bodyReps ?? 0) + (extra.bodyReps ?? 0), cardioSets: (prev?.cardioSets ?? 0) + (extra.cardioSets ?? 0),
      sets: (prev?.sets ?? 0) + sets.length, volumeKg: Math.round((prev?.volumeKg ?? 0) + volume),
      finished: (prev?.finished ?? false) || s.status === "finished",
    });
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}

/** Días consecutivos entrenando (cuenta desde hoy o ayer). */
export function computeStreak(history: HistoryDay[]): number {
  const dates = new Set(history.map((h) => h.date));
  let day = nowDate();
  if (!dates.has(ymd(day))) day = new Date(nowDate().getTime() - 86400000);
  let n = 0;
  while (dates.has(ymd(day))) { n++; day = new Date(day.getTime() - 86400000); }
  return n;
}

/** Vista calendario de un mes: qué tocaba (plan) y qué hizo. month: 1-12. */
export async function getCalendar(year: number, month: number): Promise<CalendarDay[]> {
  const [prefs, history, titles] = await Promise.all([getPrefs(), getHistory(120), routineTitles()]);
  const done = new Map(history.map((h) => [h.date, h]));
  const today = ymd(nowDate());
  const last = new Date(year, month, 0).getDate();
  return Array.from({ length: last }, (_, i) => {
    const date = `${year}-${String(month).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`;
    const dow = DAYS[new Date(year, month - 1, i + 1).getDay()];
    const planned = prefs.plan[dow] ?? null;
    const schedule = dayPlan(prefs, date);
    return { date, planned, plannedTitle: schedule?.kind === "gym" ? titles[schedule.key] : schedule?.kind === "activity" ?
      schedule.activity === "bike_outdoor" ? "Bicicleta al aire libre" : schedule.activity === "bike_fixed" ? "Bicicleta fija" : schedule.activity === "cardio" ? "Cardio" : "Calistenia" : null,
      done: done.get(date) ?? null, isToday: date === today };
  });
}

export type DayDetail = { past: boolean; done: { name: string; sets: string[] }[]; planned: { name: string; plan: string }[] };
const kilos = (n: number) => String(n).replace(".", ",");
/** Un día puntual: lo que hizo, serie por serie; si no entrenó, los ejercicios que tocan. */
export async function getDayDetail(date: string): Promise<DayDetail> {
  const uid = await ensureAuth(), past = date < ymd(nowDate());
  const { data, error } = await supabase.from("sessions")
    .select("started_at, session_exercises(position, exercise:exercises(name, modality), sets(set_number, reps, weight_kg, is_warmup, duration_seconds, distance_km))")
    .eq("user_id", uid).eq("session_date", date).order("started_at", { ascending: true });
  if (error) throw new Error(error.message);
  const done = ((data ?? []) as any[]).flatMap((s) => [...(s.session_exercises ?? [])].sort((a, b) => a.position - b.position)).flatMap((e: any) => {
    const sets = [...(e.sets ?? [])].filter((x) => !x.is_warmup).sort((a, b) => a.set_number - b.set_number);
    return sets.length && e.exercise ? [{ name: e.exercise.name as string, sets: sets.map((x) => effortLabel(e.exercise, { reps: x.reps, weightKg: Number(x.weight_kg), durationSeconds: x.duration_seconds, distanceKm: x.distance_km == null ? null : Number(x.distance_km) })) }] : [];
  });
  const planned = done.length ? [] : (await itemsForDate(date)).map((i) => {
    const kind = { name: i.name, modality: i.modality ?? "weights" } as Parameters<typeof effortUnit>[0];
    return { name: i.name, plan: kind.modality === "cardio" ? `${i.reps} minutos` : `${i.sets} ${i.sets === 1 ? "serie" : "series"} de ${i.reps} ${effortUnit(kind)}${i.weightKg ? ` con ${kilos(i.weightKg)} kg` : ""}` };
  });
  return { past, done, planned };
}

const WEEK_LABELS = ["Lu", "Ma", "Mi", "Ju", "Vi", "Sá", "Do"];
const MUSCLES = ["Pecho", "Hombros", "Tríceps", "Espalda", "Bíceps", "Piernas"];
/** Aparecen solo si los trabajó. */
const OTHERS = ["Abdomen", "Cardio"];
export const dayMuscles = (d: HistoryDay) => [...new Set([...musclesOf(d.title), ...(musclesOf(d.title).some((m) => MUSCLES.includes(m)) ? [] : d.muscles ?? []), ...(d.cardioSets ? ["Cardio"] : [])])];
/** Días que entrena por semana, sea gimnasio, calistenia o cardio. */
const weekGoal = (prefs: UserPrefs) => DAYS.filter((d) => prefs.plan[d] || prefs.activityHabits[d]).length;
/** Lunes de la semana de `date` (YYYY-MM-DD), en hora Argentina. */
const mondayOf = (date: string) => { const d = new Date(`${date}T12:00:00-03:00`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d; };
const shift = (d: Date, days: number) => { const x = new Date(d); x.setUTCDate(x.getUTCDate() + days); return x; };

/** Semana actual de lunes a domingo: qué toca y qué se hizo. */
export function buildWeek(prefs: UserPrefs, history: HistoryDay[], titles: Record<TemplateKey, string>): WeekDay[] {
  const today = ymd(nowDate()), monday = mondayOf(today), done = new Set(history.map((h) => h.date));
  return WEEK_LABELS.map((label, i) => {
    const date = ymd(shift(monday, i)), schedule = dayPlan(prefs, date);
    return { date, label, day: Number(date.slice(8)), isToday: date === today,
      plannedTitle: schedule?.kind === "gym" ? titles[schedule.key] : schedule?.kind === "activity" ?
        schedule.activity === "bike_outdoor" ? "Bicicleta al aire libre" : schedule.activity === "bike_fixed" ? "Bicicleta fija" : schedule.activity === "cardio" ? "Cardio" : "Calistenia" : null,
      done: done.has(date) };
  });
}

/** Grupos musculares de un título de rutina ("Pecho, hombro y tríceps" -> Pecho, Hombros, Tríceps). */
export function musclesOf(title: string): string[] {
  const t = title.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/cuerpo completo|full/.test(t)) return ["Pecho", "Espalda", "Piernas"];
  return [...MUSCLES, ...OTHERS].filter((m) => t.includes(m.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/s$/, "")));
}

/** Todo lo que muestra la pantalla de historial, en una llamada. */
export async function getHistoryOverview(): Promise<HistoryOverview> {
  const [prefs, days] = await Promise.all([getPrefs(), getHistory(60)]);
  const monday = mondayOf(ymd(nowDate()));
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const start = ymd(shift(monday, (i - 7) * 7)), end = ymd(shift(monday, (i - 6) * 7));
    const inWeek = days.filter((d) => d.date >= start && d.date < end);
    return { label: i === 7 ? "Esta" : `${Number(start.slice(8))}/${Number(start.slice(5, 7))}`, sessions: inWeek.length, volumeKg: inWeek.reduce((v, d) => v + d.volumeKg, 0) };
  });
  const since = ymd(shift(nowDate(), -30)), count = new Map<string, number>();
  for (const d of days.filter((x) => x.date >= since)) for (const m of dayMuscles(d)) count.set(m, (count.get(m) ?? 0) + 1);
  const weekDone = weeks[7].sessions, weekPlanned = weekGoal(prefs);
  const left = Math.max(0, weekPlanned - weekDone);
  const headline = !days.length ? "Tu primer entrenamiento va a aparecer acá."
    : weekPlanned && weekDone >= weekPlanned ? `Esta semana venís ${weekDone} de ${weekPlanned}. Semana completa.`
    : weekDone && !weekPlanned ? `Esta semana hiciste ${weekDone} ${weekDone === 1 ? "entrenamiento" : "entrenamientos"}.`
    : weekDone ? `Esta semana venís ${weekDone} de ${weekPlanned}. ${left === 1 ? "Te falta uno" : `Te faltan ${left}`}.`
    : "Esta semana todavía no entrenaste. ¿Arrancamos?";
  return { headline, weekStart: ymd(monday), weekDone, weekPlanned, streakDays: computeStreak(days), weeks, muscles: [...MUSCLES, ...OTHERS.filter((name) => count.get(name))].map((name) => ({ name, sessions: count.get(name) ?? 0 })), days };
}

/** Una sola llamada para armar la pantalla principal: plan, propuesta de hoy, sesión y racha. */
export async function bootAgent(): Promise<AgentBoot> {
  const [prefs, session, history, titles] = await Promise.all([getPrefs(), findTodaySession(), getHistory(30), routineTitles()]);
  const brief = await getDailyBrief();
  const today = ymd(nowDate());
  const weekStart = new Date(nowDate().getTime() - ((nowDate().getDay() + 6) % 7) * 86400000);
  const weekDone = history.filter((h) => h.date >= ymd(weekStart)).length;
  const weekPlanned = weekGoal(prefs);
  const doneToday = history.some((h) => h.date === today && h.finished);
  if (doneToday) {
    brief.headline = "Hoy ya entrenaste. Buen laburo, descansá.";
    brief.notificationBody = brief.headline;
  }
  return { prefs, brief, session, streakDays: computeStreak(history), weekDone, weekPlanned, doneToday,
    week: buildWeek(prefs, history, titles), recent: history.filter((h) => h.date !== today).slice(0, 3) };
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
