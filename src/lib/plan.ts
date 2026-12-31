import { nowDate, sessionDay } from "@/lib/clock";
import { supabase } from "@/lib/supabase";
import { ensureAuth, loadSession, loadPrevious } from "@/lib/gym";
import { getRoutine } from "@/lib/routines";
import type { ActivityKind, DailyBrief, DayKey, ExerciseSuggestion, RoutineItem, Session, TemplateKey, UserPrefs, UserProfile } from "@/types/gym";
import { isStuckSession } from "@/lib/adaptive";
import { dayPlan, argDate, dayOf } from "@/lib/schedule-model";
import { shownTips, workHistory, type ExerciseHistory } from "@/lib/day-plan";
import { pickForDay, progressionFor, workingWeight, type Progression } from "@/lib/progression";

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
    title: "Full body",
    exercises: ["Prensa", "Press de pecho en máquina", "Jalón al pecho", "Press de hombros en máquina", "Curl femoral"],
  },
};

const DAYS: DayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
/** Lo armado para esta fecha puntual le gana a lo que se repite cada semana. */
const todayItems = (prefs: UserPrefs) => prefs.trainingExtraItems[argDate()] ?? prefs.trainingExtraItems[todayKey()] ?? [];
const todayKey = (): DayKey => {
  // día de la semana en hora Argentina
  const d = new Date(nowDate().toLocaleString("en-US", { timeZone: "America/Argentina/Buenos_Aires" }));
  return DAYS[d.getDay()];
};
const kg = (n: number) => String(n).replace(".", ",");

// ---------- Preferencias ----------

const toPrefs = (r: any): UserPrefs => ({
  visible: r.visible,
  plan: r.plan,
  routineVariety: r.routine_variety ?? "rotate",
  activityHabits: r.activity_habits ?? {},
  trainingOverrides: r.training_overrides ?? {},
  trainingExtras: r.training_extras ?? {},
  trainingExtraItems: r.training_extra_items ?? {},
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
  activityHabits?: UserPrefs["activityHabits"];
  trainingOverrides?: UserPrefs["trainingOverrides"];
  trainingExtras?: UserPrefs["trainingExtras"];
  trainingExtraItems?: UserPrefs["trainingExtraItems"];
  routineVariety?: UserPrefs["routineVariety"];
  notificationsEnabled?: boolean;
  notifyTime?: string;
}): Promise<UserPrefs> {
  const current = await getPrefs();
  const next = {
    visible: { ...current.visible, ...(patch.visible ?? {}) },
    plan: { ...current.plan, ...(patch.plan ?? {}) },
    activity_habits: patch.activityHabits ?? current.activityHabits,
    training_overrides: patch.trainingOverrides ?? current.trainingOverrides,
    training_extras: patch.trainingExtras ?? current.trainingExtras,
    training_extra_items: patch.trainingExtraItems ?? current.trainingExtraItems,
    routine_variety: patch.routineVariety ?? current.routineVariety,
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
    const { data, error: e } = await supabase.from("sessions").insert({ user_id: uid, title, ...sessionDay() }).select("id").single();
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
  const date = argDate();
  const scheduled = templateOverride ? { kind: "gym" as const, key: templateOverride } : dayPlan(prefs, date);
  const key = scheduled?.kind === "gym" ? scheduled.key : null;
  if (scheduled?.kind === "activity") {
    const baseTitle = scheduled.activity === "bike_outdoor" ? "Bicicleta al aire libre" : scheduled.activity === "bike_fixed" ? "Bicicleta fija" : scheduled.activity === "calisthenics" ? "Calistenia" : "Cardio";
    const extraNames = (todayItems(prefs)).map((item) => item.name);
    const title = extraNames.length === 1 || (extraNames.length === 2 && new Set(todayItems(prefs).map((item) => item.modality)).size === 2) ? extraNames.join(" y ") : baseTitle;
    return { date, templateKey: null, activity: scheduled.activity, isRestDay: false, title,
      notificationTitle: "¿Vas a entrenar hoy?", notificationBody: `Hoy tenías ${title.toLowerCase()} en tu plan. Abrí la app y confirmale al coach.`,
      headline: `Hoy toca ${title.toLowerCase()}. Arrancá cuando quieras.`, suggestions: [] };
  }
  if (!key) {
    const hasWeeklyPlan = Object.values(prefs.plan).some(Boolean) || Object.values(prefs.activityHabits).some(Boolean);
    return {
      date, templateKey: null, isRestDay: true, title: "Descanso",
      notificationTitle: hasWeeklyPlan ? "¿Vas al gimnasio igual hoy?" : "Hoy descansás",
      notificationBody: hasWeeklyPlan ? "Hoy te tocaba descansar. Abrí la app y contale al coach qué vas a hacer." : "Hoy no toca entrenar. Mañana seguimos.",
      headline: "Hoy descansás. Recuperar también es entrenar.",
      suggestions: [],
    };
  }
  const routine = await getRoutine(key);
  const addedModes = prefs.trainingExtras[todayKey()] ?? [];
  const extraItems = todayItems(prefs);
  const extraNames = extraItems.map((item) => item.name);
  const extraTitle = [...addedModes.map((mode) => mode === "cardio" ? "cardio" : "calistenia"), ...extraNames].join(" y ");
  const tpl = { title: routine.title + (extraTitle ? ` + ${extraTitle}` : "") };
  const history = await loadPrevious("");
  const { data: prior } = await supabase.from("sessions")
    .select("session_exercises(exercise_id,target_sets,stopped_early,sets(is_warmup))")
    .lt("session_date", nowDate().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }))
    .order("session_date", { ascending: false }).order("started_at", { ascending: false }).limit(100);
  // Solo importa la sesión más reciente de cada ejercicio, aunque se haya completado.
  const lastByExercise = new Map<string, { stopped: boolean; done: number; target: number }>();
  for (const session of (prior ?? []) as any[]) for (const row of session.session_exercises ?? []) {
    if (lastByExercise.has(row.exercise_id)) continue;
    const done = (row.sets ?? []).filter((s: any) => !s.is_warmup).length;
    if (done) lastByExercise.set(row.exercise_id, { stopped: row.stopped_early, done, target: row.target_sets });
  }
  const work = await workHistory(routine.items.map((it) => it.exerciseId)).catch(() => new Map<string, ExerciseHistory>());
  // Solo se cuenta lo que hoy corresponde ofrecer: como mucho dos, y las subidas ya empezadas.
  const found = routine.items.flatMap((it) => { const h = work.get(it.exerciseId), p = h && progressionFor({ ...h, sets: it.sets, reps: it.reps }); return p ? [p] : []; });
  const picked: Progression[] = [...found.filter((p) => p.step), ...pickForDay(found, await shownTips(), date)];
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
    // El peso no sube solo: se arranca con el de siempre y la mejora se propone aparte, en una serie.
    const h = work.get(it.exerciseId), w = workingWeight(h?.days ?? []) ?? prev.weightKg;
    const p = picked.find((x) => x.exerciseId === it.exerciseId);
    return { exerciseName: it.name, lastWeightKg: prev.weightKg, suggestedWeightKg: w,
      text: p ? `${p.reason} ${p.message}` : `${it.name}: ${it.sets}×${it.reps} con ${kg(w)} kg, como venís haciendo.` };
  });
  const unfinished = suggestions.find((s) => lastByExercise.get(routine.items.find((i) => i.name === s.exerciseName)?.exerciseId ?? "")?.stopped);
  const headline = unfinished ? unfinished.text : "Arrancá cuando quieras y contame cómo te va.";
  return {
    date, templateKey: key, isRestDay: false, title: tpl.title,
    notificationTitle: "¿Vas a entrenar hoy?",
    notificationBody: `Hoy tenías ${tpl.title.toLowerCase()} en tu plan. Abrí la app y confirmale al coach.`, headline, suggestions,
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

/** Lo que se arma en un día de calistenia si no pidió otra cosa. El aviso diario usa los mismos: push-worker. */
export const CALISTHENICS = ["Flexiones de brazos", "Dominadas", "Elevación de piernas"];
/** Lo que se carga en un día de actividad si no eligió nada. */
const ACTIVITY_DEFAULTS: Record<ActivityKind, string[]> = { bike_outdoor: ["Bicicleta al aire libre"], bike_fixed: ["Bicicleta fija"], cardio: ["Correr"], calisthenics: CALISTHENICS };

/** Los ejercicios que tocan en una fecha, con series y repeticiones. Vacío = descanso. */
export async function itemsForDate(date: string, known?: UserPrefs): Promise<RoutineItem[]> {
  const prefs = known ?? await getPrefs(), plan = dayPlan(prefs, date);
  if (!plan) return [];
  const extras = (prefs.trainingExtraItems[date] ?? prefs.trainingExtraItems[dayOf(date)] ?? []) as RoutineItem[];
  if (plan.kind === "gym") {
    const modes = prefs.trainingExtras[dayOf(date)] ?? [];
    return [...(await getRoutine(plan.key)).items, ...await defaultItems([...(modes.includes("cardio") ? ["Correr"] : []), ...(modes.includes("calisthenics") ? ["Flexiones de brazos", "Dominadas"] : [])]), ...extras];
  }
  if (plan.activity.startsWith("bike") || !extras.length) return [...await defaultItems(ACTIVITY_DEFAULTS[plan.activity]), ...extras];
  return extras;
}
async function defaultItems(names: string[]): Promise<RoutineItem[]> {
  if (!names.length) return [];
  const { data, error } = await supabase.from("exercises").select("id, name, default_sets, default_reps, modality, equipment").in("name", names).is("owner", null);
  if (error) throw new Error(error.message);
  return names.flatMap((name) => { const e = (data ?? []).find((x: any) => x.name === name) as any; return e ? [{ exerciseId: e.id, name, sets: e.default_sets, reps: e.default_reps, weightKg: 0, modality: e.modality, equipment: e.equipment }] : []; });
}

/** Devuelve la sesión activa de hoy o null si no hay ninguna cargada (estado "no hay rutinas cargadas"). */
export async function findTodaySession(): Promise<Session | null> {
  const uid = await ensureAuth();
  const today = nowDate().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const { data } = await supabase.from("sessions").select("id").eq("user_id", uid).eq("status", "active")
    .eq("session_date", today).order("started_at", { ascending: false }).limit(1).maybeSingle();
  return data ? loadSession(data.id) : null;
}

/** "Cargar rutina": crea la sesión de hoy desde una plantilla, con los pesos que propone el agente. */
export async function startSession(templateKey?: TemplateKey): Promise<Session> {
  const uid = await ensureAuth();
  const existing = await findTodaySession();
  if (existing && !isStuckSession(existing)) return existing;
  const brief = await getDailyBrief(templateKey);
  // Quedó creada sin ejercicios (se cortó a la mitad): se rehace en vez de darla por terminada.
  if (existing) {
    const { error } = await supabase.from("sessions").delete().eq("id", existing.id);
    if (error) throw new Error(error.message);
  }
  if (brief.activity) {
    const prefs = await getPrefs();
    const customExtras = todayItems(prefs);
    const names = customExtras.length && !brief.activity.startsWith("bike") ? [] : ACTIVITY_DEFAULTS[brief.activity];
    const [{ data: activities, error: activityError }, { data: customCatalog, error: customError }] = await Promise.all([
      names.length ? supabase.from("exercises").select("id, name, rest_seconds, default_sets, default_reps, default_weight_kg").in("name", names).is("owner", null)
        : Promise.resolve({ data: [], error: null } as any),
      customExtras.length ? supabase.from("exercises").select("id, rest_seconds").in("id", customExtras.map((item) => item.exerciseId))
        : Promise.resolve({ data: [], error: null } as any),
    ]);
    if (activityError || customError || names.some((name) => !activities?.some((item: any) => item.name === name))) throw new Error(activityError?.message ?? customError?.message ?? "No encontré la actividad en el catálogo.");
    const { data: activitySession, error: sessionError } = await supabase.from("sessions").insert({ user_id: uid, title: brief.title, ...sessionDay() }).select("id").single();
    if (sessionError || !activitySession) throw new Error(sessionError?.message ?? "No pude iniciar la actividad.");
    const entries = names.map((name, index) => {
      const exercise = activities.find((item: any) => item.name === name) as any;
      return { session_id: activitySession.id, user_id: uid, exercise_id: exercise.id, position: index + 1,
        target_sets: exercise.default_sets, target_reps: exercise.default_reps, target_weight_kg: Number(exercise.default_weight_kg), rest_seconds: exercise.rest_seconds };
    });
    const customRows = customExtras.map((item, index) => ({ session_id: activitySession.id, user_id: uid,
      exercise_id: item.exerciseId, position: entries.length + index + 1, target_sets: item.sets,
      target_reps: item.reps, target_weight_kg: item.weightKg,
      rest_seconds: customCatalog?.find((exercise: any) => exercise.id === item.exerciseId)?.rest_seconds ?? 60 }));
    const { error: entriesError } = await supabase.from("session_exercises").insert([...entries, ...customRows]);
    if (entriesError) { await supabase.from("sessions").delete().eq("id", activitySession.id); throw new Error(entriesError.message); }
    return loadSession(activitySession.id);
  }
  const key = brief.templateKey ?? templateKey ?? "push";
  const routine = await getRoutine(key);
  if (!routine.items.length) throw new Error("No hay ejercicios para esa rutina");
  const { data: exs } = await supabase.from("exercises").select("id, rest_seconds").in("id", routine.items.map((i) => i.exerciseId));
  const { data: s, error: sErr } = await supabase.from("sessions").insert({ user_id: uid, title: routine.title, ...sessionDay() }).select().single();
  if (sErr || !s) throw new Error(sErr?.message ?? "No se pudo crear la sesión");
  const rows = routine.items.map((it, i) => ({
    session_id: s.id, user_id: uid, exercise_id: it.exerciseId, position: i + 1, target_sets: it.sets, target_reps: it.reps,
    target_weight_kg: brief.suggestions.find((x) => x.exerciseName === it.name)?.suggestedWeightKg ?? it.weightKg ?? 0,
    rest_seconds: (exs ?? []).find((e: any) => e.id === it.exerciseId)?.rest_seconds ?? 90,
  }));
  const { error: iErr } = await supabase.from("session_exercises").insert(rows as any[]);
  if (iErr) { await supabase.from("sessions").delete().eq("id", s.id); throw new Error(iErr.message); }
  const prefs = await getPrefs();
  const extraModes = prefs.trainingExtras[todayKey()] ?? [];
  const customExtras = todayItems(prefs);
  if (extraModes.length) {
    const extraNames = [...(extraModes.includes("cardio") ? ["Correr"] : []), ...(extraModes.includes("calisthenics") ? ["Flexiones de brazos", "Dominadas"] : [])];
    const { data: extraExercises, error: extraError } = await supabase.from("exercises").select("id, name, rest_seconds, default_sets, default_reps, default_weight_kg").in("name", extraNames);
    if (extraError) throw new Error(extraError.message);
    const extraRows = (extraExercises ?? []).map((exercise: any, index: number) => ({ session_id: s.id, user_id: uid,
      exercise_id: exercise.id, position: routine.items.length + index + 1, target_sets: exercise.default_sets,
      target_reps: exercise.default_reps, target_weight_kg: Number(exercise.default_weight_kg), rest_seconds: exercise.rest_seconds }));
    if (extraRows.length) { const { error } = await supabase.from("session_exercises").insert(extraRows); if (error) throw new Error(error.message); }
  }
  if (customExtras.length) {
    const { data: extraExercises, error } = await supabase.from("exercises").select("id, rest_seconds")
      .in("id", customExtras.map((item) => item.exerciseId));
    if (error) throw new Error(error.message);
    const defaultExtraCount = (extraModes.includes("cardio") ? 1 : 0) + (extraModes.includes("calisthenics") ? 2 : 0);
    const extraRows = customExtras.map((item, index) => ({ session_id: s.id, user_id: uid,
      exercise_id: item.exerciseId, position: routine.items.length + defaultExtraCount + index + 1,
      target_sets: item.sets, target_reps: item.reps, target_weight_kg: item.weightKg,
      rest_seconds: extraExercises?.find((exercise: any) => exercise.id === item.exerciseId)?.rest_seconds ?? 60 }));
    const { error: insertError } = await supabase.from("session_exercises").insert(extraRows);
    if (insertError) throw new Error(insertError.message);
  }
  return loadSession(s.id);
}
