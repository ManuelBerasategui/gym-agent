import { cardioSeconds, effortLabel, effortTotals } from "@/lib/effort";
import { nowDate, sessionDay } from "@/lib/clock";
import { supabase } from "@/lib/supabase";
import { askCoach } from "@/lib/coach";
import type {
  CoachContext,
  CoachResponse,
  Exercise,
  Feel,
  LogSetInput,
  Session,
  SessionExercise,
  SessionSummary,
  SetLog,
} from "@/types/gym";

/* eslint-disable @typescript-eslint/no-explicit-any */

// ---------- Auth ----------

/** Garantiza un usuario (anónimo) con sesión. Se llama solo desde las demás funciones. */
let authInFlight: Promise<string> | null = null;
// Si cambia el usuario (ingresa con email, sale), el próximo ensureAuth vuelve a resolverlo.
if (typeof window !== "undefined") {
  supabase.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") authInFlight = null;
  });
}

export function ensureAuth(): Promise<string> {
  // Una sola resolución aunque se llame en paralelo (si no, se crean varios usuarios anónimos).
  if (!authInFlight) {
    authInFlight = (async () => {
      const { data } = await supabase.auth.getSession();
      if (data.session) {
        // Una sesión guardada puede estar vencida o ser de un usuario que ya no existe:
        // se valida contra el servidor y, si no sirve, se arranca una nueva en vez de fallar al guardar.
        const { data: u, error: uErr } = await supabase.auth.getUser();
        if (!uErr && u.user) return u.user.id;
        await supabase.auth.signOut({ scope: "local" });
      }
      const { data: created, error } = await supabase.auth.signInAnonymously();
      if (error || !created.user) throw new Error(`Auth anónima falló: ${error?.message ?? "sin usuario"}`);
      return created.user.id;
    })().catch((e) => { authInFlight = null; throw e; });
  }
  return authInFlight;
}

// ---------- Mapeos fila -> tipo ----------

const toExercise = (r: any): Exercise => ({
  id: r.id,
  name: r.name,
  muscleGroup: r.muscle_group,
  swapGroup: r.swap_group,
  defaultSets: r.default_sets,
  defaultReps: r.default_reps,
  defaultWeightKg: Number(r.default_weight_kg),
  restSeconds: r.rest_seconds,
  aliases: r.aliases ?? [],
  modality: r.modality ?? "weights",
  equipment: r.equipment ?? "free_weight",
});

const toSet = (r: any): SetLog => ({
  id: r.id,
  sessionExerciseId: r.session_exercise_id,
  setNumber: r.set_number,
  reps: r.reps,
  weightKg: Number(r.weight_kg),
  restSeconds: r.rest_seconds,
  feel: r.feel,
  createdAt: r.created_at,
  isWarmup: Boolean(r.is_warmup),
  isEstimated: Boolean(r.is_estimated),
  durationSeconds: r.duration_seconds ?? null,
  distanceKm: r.distance_km == null ? null : Number(r.distance_km),
});

const toSessionExercise = (r: any, previous: SessionExercise["previous"]): SessionExercise => ({
  id: r.id,
  sessionId: r.session_id,
  position: r.position,
  exercise: toExercise(r.exercise),
  targetSets: r.target_sets,
  stoppedEarly: Boolean(r.stopped_early),
  warmupDone: Boolean(r.warmup_done) || Boolean((r.sets ?? []).some((set: any) => set.is_warmup)),
  warmupChecked: Boolean(r.warmup_checked) || Boolean(r.warmup_done) || Boolean((r.sets ?? []).some((set: any) => set.is_warmup)),
  targetReps: r.target_reps,
  targetWeightKg: Number(r.target_weight_kg),
  restSeconds: r.rest_seconds,
  sets: (r.sets ?? []).filter((set: any) => !set.is_warmup).map(toSet).sort((a: SetLog, b: SetLog) => a.setNumber - b.setNumber),
  previous,
});

const SESSION_SELECT = "*, session_exercises(*, exercise:exercises(*), sets(*))";

/** Última serie de cada ejercicio en OTRAS sesiones (para "la última: 40 kg × 8"). */
export async function loadPrevious(sessionId: string): Promise<Map<string, { weightKg: number; reps: number }>> {
  const { data, error } = await supabase
    .from("sets")
    .select("reps, weight_kg, created_at, session_exercises!inner(exercise_id, session_id)")
    .order("created_at", { ascending: false })
    .eq("is_warmup", false)
    .limit(300);
  if (error) throw new Error(error.message);
  const map = new Map<string, { weightKg: number; reps: number }>();
  for (const row of (data ?? []) as any[]) {
    const se = row.session_exercises;
    if (se.session_id === sessionId || map.has(se.exercise_id)) continue;
    map.set(se.exercise_id, { weightKg: Number(row.weight_kg), reps: row.reps });
  }
  return map;
}

export async function loadSession(sessionId: string): Promise<Session> {
  const [{ data, error }, previous] = await Promise.all([
    supabase.from("sessions").select(SESSION_SELECT).eq("id", sessionId).single(),
    loadPrevious(sessionId),
  ]);
  if (error || !data) throw new Error(error?.message ?? "Sesión no encontrada");
  const d: any = data;
  return {
    id: d.id,
    title: d.title,
    date: d.session_date,
    status: d.status,
    startedAt: d.started_at,
    finishedAt: d.finished_at,
    exercises: (d.session_exercises as any[])
      .sort((a, b) => a.position - b.position)
      .map((r) => toSessionExercise(r, previous.get(r.exercise_id) ?? null)),
  };
}

// ---------- API pública (lo que consume la UI) ----------

/** Carga la rutina de hoy; la crea la primera vez (con la rutina por defecto). */
export async function getTodaySession(): Promise<Session> {
  await ensureAuth();
  const { data: sid, error } = await supabase.rpc("get_or_create_today_session");
  if (error || !sid) throw new Error(error?.message ?? "No se pudo crear la sesión");
  return loadSession(sid as string);
}

/** Contexto compacto para el coach a partir de la sesión cargada. */
export function buildCoachContext(session: Session, sessionExerciseId: string, lastSet?: SetLog): CoachContext {
  const idx = session.exercises.findIndex((e) => e.id === sessionExerciseId);
  const cur = session.exercises[idx];
  const doneSets = session.exercises.reduce((n, e) => n + e.sets.length, 0);
  return {
    sessionId: session.id,
    title: session.title,
    elapsedMinutes: Math.round((Date.now() - new Date(session.startedAt).getTime()) / 60000),
    completedSets: doneSets,
    totalSets: session.exercises.reduce((n, e) => n + e.targetSets, 0),
    current: {
      sessionExerciseId: cur.id,
      name: cur.exercise.name,
      muscleGroup: cur.exercise.muscleGroup,
      setsDone: cur.sets.length,
      targetSets: cur.targetSets,
      targetReps: cur.targetReps,
      targetWeightKg: cur.targetWeightKg,
      restSeconds: cur.restSeconds,
      modality: cur.exercise.modality ?? "weights",
    },
    lastSet: lastSet ? { reps: lastSet.reps, weightKg: lastSet.weightKg, feel: lastSet.feel } : undefined,
    previous: cur.previous,
    remainingExercises: session.exercises
      .filter((e, i) => i > idx && e.sets.length < e.targetSets)
      .map((e) => e.exercise.name),
  };
}

/**
 * Guarda una serie (peso en kg, reps, descanso, feel) y devuelve la decisión del coach
 * para la próxima. Devuelve la sesión actualizada para que la UI solo haga setState.
 */
export async function logSet(input: LogSetInput): Promise<{ set: SetLog; decision: CoachResponse; session: Session }> {
  await ensureAuth();
  const { data: se, error: seErr } = await supabase
    .from("session_exercises")
    .select("session_id, sets(set_number,is_warmup)")
    .eq("id", input.sessionExerciseId)
    .single();
  if (seErr || !se) throw new Error(seErr?.message ?? "Ejercicio de sesión no encontrado");
  const setNumber = ((se as any).sets as any[]).filter((set) => !set.is_warmup).length + 1;

  const { data: row, error } = await supabase
    .from("sets")
    .insert({
      session_exercise_id: input.sessionExerciseId,
      set_number: setNumber,
      reps: input.reps,
      weight_kg: input.weightKg,
      rest_seconds: input.restSeconds ?? null,
      feel: (input.feel ?? null) as Feel | null,
      is_warmup: input.isWarmup ?? false,
    })
    .select()
    .single();
  if (error || !row) throw new Error(error?.message ?? "No se pudo guardar la serie");
  const set = toSet(row);

  const session = await loadSession((se as any).session_id);
  const decision: CoachResponse = input.isWarmup
    ? { message: "Entrada en calor anotada.", source: "rules" }
    : await askCoach({ kind: "after_set", context: buildCoachContext(session, input.sessionExerciseId, set) });

  // Persistimos el ajuste como objetivo de la próxima serie.
  if (decision.next) {
    await supabase
      .from("session_exercises")
      .update({ target_weight_kg: decision.next.weightKg, target_reps: decision.next.reps, rest_seconds: decision.next.restSeconds })
      .eq("id", input.sessionExerciseId);
    const cur = session.exercises.find((e) => e.id === input.sessionExerciseId);
    if (cur) {
      cur.targetWeightKg = decision.next.weightKg;
      cur.targetReps = decision.next.reps;
      cur.restSeconds = decision.next.restSeconds;
    }
  }
  return { set, decision, session };
}

/** Cómo salió la última serie. Con eso se ajusta el peso de la próxima. */
export async function rateLastSet(session: Session, feel: Feel): Promise<{ session: Session; message: string }> {
  await ensureAuth();
  const last = session.exercises.flatMap((exercise) => exercise.sets.map((set) => ({ exercise, set }))).sort((a, b) => b.set.createdAt.localeCompare(a.set.createdAt))[0];
  if (!last) return { session, message: "" };
  const { error } = await supabase.from("sets").update({ feel }).eq("id", last.set.id);
  if (error) throw new Error(error.message);
  const decision = await askCoach({ kind: "after_set", context: buildCoachContext(session, last.exercise.id, { ...last.set, feel }) });
  if (decision.next) {
    const { error: targetError } = await supabase.from("session_exercises")
      .update({ target_weight_kg: decision.next.weightKg, target_reps: decision.next.reps, rest_seconds: Math.max(0, last.exercise.restSeconds) }).eq("id", last.exercise.id);
    if (targetError) throw new Error(targetError.message);
  }
  return { session: await loadSession(session.id), message: decision.next && feel !== "ok" ? decision.message : "" };
}

/** "Máquina ocupada": cambia el ejercicio por uno equivalente (mismo swapGroup). */
export async function swapExercise(sessionExerciseId: string): Promise<{ session: Session; message: string }> {
  await ensureAuth();
  const { data: se, error } = await supabase
    .from("session_exercises")
    .select("session_id, exercise_id, exercise:exercises(*)")
    .eq("id", sessionExerciseId)
    .single();
  if (error || !se) throw new Error(error?.message ?? "Ejercicio no encontrado");
  const current = toExercise((se as any).exercise);

  const { data: inSession } = await supabase
    .from("session_exercises")
    .select("exercise_id")
    .eq("session_id", (se as any).session_id);
  const used = new Set((inSession ?? []).map((r: any) => r.exercise_id));

  const { data: options } = await supabase
    .from("exercises")
    .select("*")
    .eq("swap_group", current.swapGroup)
    .order("name");
  const pick = (options ?? []).find((o: any) => !used.has(o.id));
  if (!pick) {
    const session = await loadSession((se as any).session_id);
    return { session, message: `No hay otro equivalente a ${current.name}. Probá hacerlo más tarde.` };
  }
  const replacement = toExercise(pick);
  const { error: upErr } = await supabase
    .from("session_exercises")
    .update({
      exercise_id: replacement.id,
      target_weight_kg: replacement.defaultWeightKg,
      rest_seconds: replacement.restSeconds,
    })
    .eq("id", sessionExerciseId);
  if (upErr) throw new Error(upErr.message);
  const session = await loadSession((se as any).session_id);
  return { session, message: `${current.name} ocupada. Hacé ${replacement.name}: mismo músculo, sin esperar.` };
}

/** Agrega un ejercicio nuevo a la sesión o ajusta el objetivo si ya estaba cargado. */
export async function addExerciseToSession(sessionId: string | null, query: string, targetSets = 3, targetReps = 10, weightKg?: number): Promise<{ session: Session; name: string; added: boolean }> {
  const uid = await ensureAuth();
  let activeSessionId = sessionId;
  if (!activeSessionId) {
    const today = nowDate().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
    const { data: existing } = await supabase.from("sessions").select("id").eq("user_id", uid).eq("session_date", today).eq("status", "active").order("started_at", { ascending: false }).limit(1).maybeSingle();
    if (existing) activeSessionId = existing.id;
    else {
      const { data, error } = await supabase.from("sessions").insert({ user_id: uid, title: "Entrenamiento libre", ...sessionDay() }).select("id").single();
      if (error || !data) throw new Error(error?.message ?? "No se pudo crear el entrenamiento");
      activeSessionId = data.id;
    }
  }
  if (!activeSessionId) throw new Error("No se pudo encontrar la sesión de hoy.");
  const resolvedSessionId = activeSessionId;
  const normalized = (value: string) => value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  const sought = normalized(query);
  const { data: catalog, error } = await supabase.from("exercises").select("*").order("name");
  if (error) throw new Error(error.message);
  const tokens = sought.split(/\s+/).filter((token) => token.length > 2);
  const scored = (catalog ?? []).map((item: any) => {
    const candidates = [item.name, ...(item.aliases ?? [])].map(normalized);
    const exact = candidates.some((candidate) => candidate === sought || candidate.includes(sought) || sought.includes(candidate));
    const bestTokenMatch = Math.max(0, ...candidates.map((candidate) => tokens.filter((token) => candidate.includes(token)).length));
    return { item, score: exact ? 100 : bestTokenMatch };
  }).sort((a, b) => b.score - a.score);
  const match = scored[0];
  if (!match || match.score < (tokens.length > 1 ? 2 : 1)) throw new Error(`No encontré "${query}" en los ejercicios disponibles.`);
  const exercise = match.item;
  const { data: rows, error: sessionError } = await supabase.from("session_exercises").select("id, exercise_id, position, target_sets, sets(set_number,is_warmup)").eq("session_id", resolvedSessionId).order("position");
  if (sessionError) throw new Error(sessionError.message);
  const current = rows?.find((row: any) => row.exercise_id === exercise.id) as any;
  if (current) {
    const completed = (current.sets ?? []).filter((set: any) => !set.is_warmup).length;
    const patch: Record<string, number> = { target_sets: Math.max(completed, Math.min(12, Math.max(1, targetSets))), target_reps: Math.min(100, Math.max(1, targetReps)) };
    patch.position = Math.min(0, ...(rows ?? []).map((row: any) => Number(row.position))) - 1;
    if (weightKg !== undefined) patch.target_weight_kg = Math.max(0, weightKg);
    const { error: updateError } = await supabase.from("session_exercises").update(patch).eq("id", current.id);
    if (updateError) throw new Error(updateError.message);
    return { session: await loadSession(resolvedSessionId), name: exercise.name, added: false };
  }
  const history = await loadPrevious(resolvedSessionId);
  const { error: insertError } = await supabase.from("session_exercises").insert({
    session_id: resolvedSessionId, user_id: uid, exercise_id: exercise.id,
    position: Math.min(0, ...(rows ?? []).map((row: any) => Number(row.position))) - 1,
    target_sets: Math.min(12, Math.max(1, targetSets)), target_reps: Math.min(100, Math.max(1, targetReps)),
    target_weight_kg: weightKg ?? history.get(exercise.id)?.weightKg ?? Number(exercise.default_weight_kg), rest_seconds: exercise.rest_seconds,
  });
  if (insertError) throw new Error(insertError.message);
  return { session: await loadSession(resolvedSessionId), name: exercise.name, added: true };
}

/** Cierra la sesión y devuelve el resumen + peso de partida para la próxima vez. */
export async function finishSession(sessionId: string): Promise<SessionSummary> {
  await ensureAuth();
  const session = await loadSession(sessionId);
  await supabase
    .from("sessions")
    .update({ status: "finished", finished_at: new Date().toISOString() })
    .eq("id", sessionId);
  return summarize(session);
}

/** Resumen de un entrenamiento: lo hecho, lo que mejoró y con cuánto arrancar la próxima. */
export function summarize(session: Session): SessionSummary {
  const done = session.exercises.filter((e) => e.sets.length > 0);
  const exercises = done.map((e) => {
    const best = Math.max(...e.sets.map((s) => s.weightKg));
    const last = e.sets[e.sets.length - 1];
    return {
      name: e.exercise.name,
      sets: e.sets.length,
      bestWeightKg: best,
      bestReps: Math.max(...e.sets.map((s) => s.reps)),
      previousWeightKg: e.previous?.weightKg ?? null,
      improved: !e.previous || e.exercise.modality === "cardio" ? false : e.exercise.modality === "calisthenics" ? best > e.previous.weightKg || (best === e.previous.weightKg && Math.max(...e.sets.map((s) => s.reps)) > e.previous.reps) : best > e.previous.weightKg,
      nextStartWeightKg: last.feel === "hard" ? last.weightKg : e.targetWeightKg,
      nextTargetReps: e.targetReps,
      modality: e.exercise.modality ?? "weights",
      detail: e.exercise.modality === "cardio" ? effortLabel(e.exercise, { reps: 0, weightKg: 0, durationSeconds: e.sets.reduce((n, s) => n + cardioSeconds(s), 0), distanceKm: e.sets.reduce((n, s) => n + (s.distanceKm ?? 0), 0) })
        : effortLabel(e.exercise, [...e.sets].sort((a, b) => b.weightKg - a.weightKg || b.reps - a.reps)[0]),
      next: e.exercise.modality === "cardio" ? undefined : effortLabel(e.exercise, { reps: e.targetReps, weightKg: e.targetWeightKg }),
    };
  });
  const totalSets = done.reduce((n, e) => n + e.sets.length, 0);
  const totalVolumeKg = Math.round(done.reduce((n, e) => n + e.sets.reduce((v, s) => v + s.weightKg * s.reps, 0), 0));
  const extra = effortTotals(done.map((e) => ({ exercise: e.exercise, sets: e.sets })));
  const improvedCount = exercises.filter((e) => e.improved).length;
  return {
    sessionId: session.id,
    ...extra,
    // Si anotó la corrida al volver, vale lo que corrió y no el rato que tuvo la app abierta.
    durationMinutes: Math.max(1, Math.round((extra.cardioSeconds ?? 0) / 60), Math.round(((session.finishedAt ? new Date(session.finishedAt).getTime() : Date.now()) - new Date(session.startedAt).getTime()) / 60000)),
    totalSets,
    totalVolumeKg,
    exercises,
    message: improvedCount
      ? `Mejoraste en ${improvedCount} ejercicio${improvedCount > 1 ? "s" : ""}. La próxima arrancamos más arriba.`
      : exercises.length && exercises.every((e) => e.modality === "cardio") ? "Actividad guardada en tu historial." : "Sesión completa. La próxima vez buscamos subir.",
  };
}
