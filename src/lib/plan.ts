import { supabase } from "@/lib/supabase";
import { ensureAuth, loadSession, loadPrevious } from "@/lib/gym";
import { getRoutine } from "@/lib/routines";
import type { DailyBrief, DayKey, ExerciseSuggestion, Session, TemplateKey, UserPrefs, UserProfile } from "@/types/gym";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const TEMPLATES: Record<TemplateKey, { title: string; exercises: string[] }> = {
  push: {
    title: "Pecho, hombro y tríceps",
    exercises: ["Press banca", "Press inclinado con mancuernas", "Press militar", "Elevaciones laterales", "Tríceps en polea"],
  },
  pull: {
    title: "Espalda y bíceps",
    exercises: ["Jalón al pecho", "Remo sentado", "Remo con mancuerna", "Pájaros con mancuernas", "Curl de bíceps"],
  },
  legs: {
    title: "Piernas",
    exercises: ["Sentadilla", "Prensa", "Peso muerto rumano", "Curl femoral", "Elevación de gemelos"],
  },
  full: {
    title: "Cuerpo completo",
    exercises: ["Prensa", "Press de pecho en máquina", "Jalón al pecho", "Press de hombros en máquina", "Curl femoral"],
  },
};

const DAYS: DayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const todayKey = (): DayKey => {
  // día de la semana en hora Argentina
  const d = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Argentina/Buenos_Aires" }));
  return DAYS[d.getDay()];
};
const kg = (n: number) => String(n).replace(".", ",");
const step = (w: number) => (w >= 20 ? 2.5 : w >= 8 ? 1 : 0.5);

// ---------- Preferencias ----------

const toPrefs = (r: any): UserPrefs => ({
  visible: r.visible,
  plan: r.plan,
  notificationsEnabled: r.notifications_enabled,
  notifyTime: r.notify_time,
  profile: {
    name: r.display_name ?? null,
    goal: r.goal ?? null,
    daysPerWeek: r.days_per_week ?? null,
    heightCm: r.height_cm === null || r.height_cm === undefined ? null : Number(r.height_cm),
    weightKg: r.weight_kg === null || r.weight_kg === undefined ? null : Number(r.weight_kg),
    trainingModes: r.training_modes ?? ["weights"],
  },
});

/** Devuelve las preferencias del usuario (las crea con valores por defecto la 1ª vez). */
export async function getPrefs(): Promise<UserPrefs> {
  const uid = await ensureAuth();
  // upsert idempotente: seguro aunque se llame en paralelo en la primera visita
  await supabase.from("user_prefs").upsert({ user_id: uid }, { onConflict: "user_id", ignoreDuplicates: true });
  const { data, error } = await supabase.from("user_prefs").select("*").eq("user_id", uid).single();
  if (error || !data) throw new Error(error?.message ?? "No se pudieron cargar las preferencias");
  return toPrefs(data);
}

/** Cambia preferencias. Ej: setPrefs({ visible: { calendar: false } }) oculta el calendario. */
export async function setPrefs(patch: {
  visible?: Partial<UserPrefs["visible"]>;
  plan?: Partial<UserPrefs["plan"]>;
  notificationsEnabled?: boolean;
  notifyTime?: string;
}): Promise<UserPrefs> {
  const current = await getPrefs();
  const next = {
    visible: { ...current.visible, ...(patch.visible ?? {}) },
    plan: { ...current.plan, ...(patch.plan ?? {}) },
    notifications_enabled: patch.notificationsEnabled ?? current.notificationsEnabled,
    notify_time: patch.notifyTime ?? current.notifyTime,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await supabase.from("user_prefs").update(next).eq("user_id", (await ensureAuth())).select().single();
  if (error || !data) throw new Error(error?.message ?? "No se pudieron guardar las preferencias");
  return toPrefs(data);
}

/** Guarda la encuesta inicial (objetivo, días, altura, peso). Se lee en getPrefs().profile / boot.prefs.profile. */
export async function saveProfile(p: Partial<UserProfile>): Promise<UserPrefs> {
  await getPrefs();
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (p.name !== undefined) patch.display_name = p.name?.trim().slice(0, 40) || null;
  if (p.goal !== undefined) patch.goal = p.goal;
  if (p.daysPerWeek !== undefined) patch.days_per_week = p.daysPerWeek;
  if (p.heightCm !== undefined) patch.height_cm = p.heightCm;
  if (p.weightKg !== undefined) patch.weight_kg = p.weightKg;
  if (p.trainingModes !== undefined) patch.training_modes = p.trainingModes;
  const { data, error } = await supabase.from("user_prefs").update(patch).eq("user_id", await ensureAuth()).select().single();
  if (error || !data) throw new Error(error?.message ?? "No se pudo guardar el perfil");
  return toPrefs(data);
}

/** Arma la rutina de hoy con ejercicios del catálogo. Conserva los que ya tienen series. */
export async function createRoutine(title: string, names: string[]): Promise<Session> {
  const uid = await ensureAuth();
  let s = await findTodaySession();
  const { data: exs, error } = await supabase.from("exercises").select("*").in("name", names);
  if (error || !exs?.length) throw new Error(error?.message ?? "No encontré esos ejercicios");
  if (!s) {
    const { data, error: e } = await supabase.from("sessions").insert({ user_id: uid, title }).select("id").single();
    if (e || !data) throw new Error(e?.message ?? "No se pudo crear la rutina");
    s = await loadSession(data.id);
  } else await supabase.from("sessions").update({ title }).eq("id", s.id);
  const kept = s.exercises.filter((e) => e.sets.length);
  const drop = s.exercises.filter((e) => !e.sets.length).map((e) => e.id);
  const history = await loadPrevious(s.id);
  const rows = names.map((n) => exs.find((e: any) => e.name === n)).filter((e: any) => e && !kept.some((k) => k.exercise.id === e.id))
    .map((e: any, i) => ({ session_id: s!.id, user_id: uid, exercise_id: e.id, position: kept.length + i + 1, target_sets: e.default_sets,
      target_reps: e.default_reps, target_weight_kg: history.get(e.id)?.weightKg ?? Number(e.default_weight_kg), rest_seconds: e.rest_seconds }));
  if (rows.length) { const { error: e } = await supabase.from("session_exercises").insert(rows); if (e) throw new Error(e.message); }
  if (drop.length) await supabase.from("session_exercises").delete().in("id", drop);
  // Lo ya hecho de otra rutina queda como completo, para que el próximo ejercicio sea de la nueva.
  for (const k of kept.filter((e) => !names.includes(e.exercise.name) && e.sets.length < e.targetSets))
    await supabase.from("session_exercises").update({ target_sets: k.sets.length }).eq("id", k.id);
  return loadSession(s.id);
}

// ---------- Brief diario proactivo ----------

/** Lo que el agente propone hoy, sin que el usuario pregunte. Directo, en voseo. */
export async function getDailyBrief(templateOverride?: TemplateKey): Promise<DailyBrief> {
  const prefs = await getPrefs();
  const key = templateOverride ?? prefs.plan[todayKey()] ?? null;
  const date = new Date().toISOString().slice(0, 10);
  if (!key) {
    return {
      date, templateKey: null, isRestDay: true, title: "Descanso",
      notificationTitle: "Hoy descansás",
      notificationBody: "Hoy no toca entrenar. Mañana seguimos.",
      headline: "Hoy descansás. Recuperar también es entrenar.",
      suggestions: [],
    };
  }
  const routine = await getRoutine(key);
  const tpl = { title: routine.title };
  const history = await loadPrevious("");
  const { data: prior } = await supabase.from("sessions")
    .select("session_exercises(exercise_id,target_sets,stopped_early,sets(is_warmup))")
    .lt("session_date", new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }))
    .order("session_date", { ascending: false }).order("started_at", { ascending: false }).limit(100);
  // Solo importa la sesión más reciente de cada ejercicio, aunque se haya completado.
  const lastByExercise = new Map<string, { stopped: boolean; done: number; target: number }>();
  for (const session of (prior ?? []) as any[]) for (const row of session.session_exercises ?? []) {
    if (lastByExercise.has(row.exercise_id)) continue;
    const done = (row.sets ?? []).filter((s: any) => !s.is_warmup).length;
    if (done) lastByExercise.set(row.exercise_id, { stopped: row.stopped_early, done, target: row.target_sets });
  }
  const suggestions: ExerciseSuggestion[] = routine.items.map((it): ExerciseSuggestion => {
    const prev = history.get(it.exerciseId);
    const last = lastByExercise.get(it.exerciseId);
    if (last?.stopped) return { exerciseName: it.name, lastWeightKg: prev?.weightKg ?? null,
      suggestedWeightKg: prev?.weightKg ?? it.weightKg ?? 0,
      text: `La última vez hiciste ${last.done}${last.target ? ` de ${last.target}` : ""} series de ${it.name}. Hoy podemos completar las que quedaron pendientes.` };
    if (it.weightKg === 0) {
      const activity = prefs.profile.trainingModes?.includes("cardio") ? "Contame cuántos minutos hiciste." : "Contame cuántas repeticiones hiciste.";
      return { exerciseName: it.name, lastWeightKg: null, suggestedWeightKg: 0, text: `${it.name}: ${it.reps} ${prefs.profile.trainingModes?.includes("cardio") ? "minutos" : "repeticiones"}. ${activity}` };
    }
    if (!prev) {
      const w = it.weightKg ?? 0;
      return { exerciseName: it.name, lastWeightKg: null, suggestedWeightKg: w,
        text: w ? `${it.name}: ${it.sets}×${it.reps}, arrancá con ${kg(w)} kg.` : `${it.name}: ${it.sets}×${it.reps}. Contame con cuánto peso lo hacés.` };
    }
    const canRise = prev.reps >= it.reps;
    const w = canRise ? prev.weightKg + step(prev.weightKg) : prev.weightKg;
    return {
      exerciseName: it.name, lastWeightKg: prev.weightKg, suggestedWeightKg: w,
      text: canRise
        ? `${it.name}: ¿probás subir ${kg(step(prev.weightKg))} kg? Pasás de ${kg(prev.weightKg)} a ${kg(w)}.`
        : `${it.name}: repetí ${kg(prev.weightKg)} kg hasta llegar a ${it.reps} repes.`,
    };
  });
  const unfinished = suggestions.find((s) => lastByExercise.get(routine.items.find((i) => i.name === s.exerciseName)?.exerciseId ?? "")?.stopped);
  const rise = suggestions.find((s) => s.lastWeightKg !== null && s.suggestedWeightKg > s.lastWeightKg);
  const headline = unfinished ? unfinished.text : rise
    ? `¿Qué te parece si hoy probás subir ${kg(rise.suggestedWeightKg - (rise.lastWeightKg ?? 0))} kg en ${rise.exerciseName}?`
    : "Arrancá cuando quieras y contame cómo te va.";
  return {
    date, templateKey: key, isRestDay: false, title: tpl.title,
    notificationTitle: `Hoy toca ${tpl.title.toLowerCase()}`,
    notificationBody: headline, headline, suggestions,
  };
}

/** Muestra la notificación del navegador (si hay permiso). Devuelve true si se mostró. */
export async function showBriefNotification(brief: DailyBrief): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)) return false;
  if (Notification.permission !== "granted") return false;
  new Notification(brief.notificationTitle, { body: brief.notificationBody });
  return true;
}

// ---------- Rutinas ----------

/** Devuelve la sesión activa de hoy o null si no hay ninguna cargada (estado "no hay rutinas cargadas"). */
export async function findTodaySession(): Promise<Session | null> {
  const uid = await ensureAuth();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const { data } = await supabase.from("sessions").select("id").eq("user_id", uid).eq("status", "active")
    .eq("session_date", today).order("started_at", { ascending: false }).limit(1).maybeSingle();
  return data ? loadSession(data.id) : null;
}

/** "Cargar rutina": crea la sesión de hoy desde una plantilla, con los pesos que propone el agente. */
export async function startSession(templateKey?: TemplateKey): Promise<Session> {
  const uid = await ensureAuth();
  const existing = await findTodaySession();
  if (existing) return existing;
  const brief = await getDailyBrief(templateKey);
  const key = brief.templateKey ?? templateKey ?? "push";
  const routine = await getRoutine(key);
  if (!routine.items.length) throw new Error("No hay ejercicios para esa rutina");
  const { data: exs } = await supabase.from("exercises").select("id, rest_seconds").in("id", routine.items.map((i) => i.exerciseId));
  const { data: s, error: sErr } = await supabase.from("sessions").insert({ user_id: uid, title: routine.title }).select().single();
  if (sErr || !s) throw new Error(sErr?.message ?? "No se pudo crear la sesión");
  const rows = routine.items.map((it, i) => ({
    session_id: s.id, user_id: uid, exercise_id: it.exerciseId, position: i + 1, target_sets: it.sets, target_reps: it.reps,
    target_weight_kg: brief.suggestions.find((x) => x.exerciseName === it.name)?.suggestedWeightKg ?? it.weightKg ?? 0,
    rest_seconds: (exs ?? []).find((e: any) => e.id === it.exerciseId)?.rest_seconds ?? 90,
  }));
  const { error: iErr } = await supabase.from("session_exercises").insert(rows as any[]);
  if (iErr) throw new Error(iErr.message);
  return loadSession(s.id);
}
