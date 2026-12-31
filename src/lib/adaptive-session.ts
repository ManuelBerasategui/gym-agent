import { sessionDay } from "@/lib/clock";
import { supabase } from "@/lib/supabase";
import { ensureAuth, loadPrevious, loadSession } from "@/lib/gym";
import { isOpenSession, matchCatalog, replacementFor } from "@/lib/adaptive";
import type { CardioPoint, Exercise, RoutineItem, Session, SessionExercise, TemplateKey } from "@/types/gym";

/* eslint-disable @typescript-eslint/no-explicit-any */
let catalogCache: { at: number; items: Exercise[] } | null = null;
/** Después de crear un ejercicio propio, el próximo pedido lo trae. */
export function forgetCatalog(): void { catalogCache = null; }
/** Catálogo de ejercicios, guardado un minuto para no pedirlo en cada mensaje. */
export async function loadCatalog(): Promise<Exercise[]> {
  if (catalogCache && Date.now() - catalogCache.at < 60000) return catalogCache.items;
  const { data, error } = await supabase.from("exercises").select("*");
  if (error) throw new Error(error.message);
  const items: Exercise[] = (data ?? []).map((r: any) => ({ id: r.id, name: r.name, muscleGroup: r.muscle_group,
    swapGroup: r.swap_group, defaultSets: r.default_sets, defaultReps: r.default_reps, defaultWeightKg: Number(r.default_weight_kg),
    restSeconds: r.rest_seconds, aliases: r.aliases ?? [], modality: r.modality, equipment: r.equipment }));
  catalogCache = { at: Date.now(), items };
  return items;
}

export async function findReportedExercise(text: string): Promise<Exercise | null> {
  return matchCatalog(text, await loadCatalog());
}

/** Sesión de hoy sin lista cerrada de ejercicios. */
export async function createOpenSession(title: string): Promise<Session> {
  const uid = await ensureAuth();
  const { data, error } = await supabase.from("sessions").insert({ user_id: uid, title, ...sessionDay() }).select("id").single();
  if (error || !data) throw new Error(error?.message ?? "No pude iniciar el entrenamiento.");
  return loadSession(data.id);
}

export type Activated = { session: Session; exercise: SessionExercise; /** Ejercicio pendiente al que reemplazó. */ replaced: string | null; /** Ya sabemos con cuánto peso lo hace. */ knownWeight: boolean };

/**
 * Deja `incoming` como el ejercicio actual. Si ya estaba en la sesión solo cambia el orden: no toca
 * el peso ni las repeticiones que el usuario ya dijo hoy. Si no estaba, ocupa el lugar de un pendiente
 * parecido para que la sesión no se alargue.
 */
export async function activateExercise(session: Session, incoming: Exercise, preferred?: TemplateKey | null): Promise<Activated> {
  const uid = await ensureAuth();
  const front = Math.min(0, ...session.exercises.map((e) => e.position)) - 1;
  const existing = session.exercises.find((e) => e.exercise.id === incoming.id);
  if (existing) {
    const isFront = session.exercises.every((e) => e.id === existing.id || e.position > existing.position);
    // Volver a uno que ya había completado: sigue abierto, sin tope de series.
    const reopen = isOpenSession(session) && existing.targetSets > 0 && existing.sets.length >= existing.targetSets;
    if (!isFront || existing.stoppedEarly || reopen) {
      const { error } = await supabase.from("session_exercises").update({ position: isFront ? existing.position : front, stopped_early: false, ...(reopen ? { target_sets: 0 } : {}) }).eq("id", existing.id);
      if (error) throw new Error(error.message);
      session = await loadSession(session.id);
    }
    return { session, exercise: session.exercises.find((e) => e.id === existing.id)!, replaced: null, knownWeight: true };
  }

  const open = isOpenSession(session);
  const ids = session.exercises.map((e) => e.id);
  const [{ data: routines, error: routineError }, previous, logged] = await Promise.all([
    supabase.from("user_routines").select("key,items").eq("user_id", uid),
    loadPrevious(session.id),
    // La vista de sesión omite las entradas en calor. También hay que conservarlas.
    ids.length ? supabase.from("sets").select("session_exercise_id").in("session_exercise_id", ids) : Promise.resolve({ data: [], error: null }),
  ]);
  if (routineError || logged.error) throw new Error((routineError ?? logged.error)!.message);
  const target = [...(routines ?? [])].sort((a, b) => Number(b.key === preferred) - Number(a.key === preferred))
    .flatMap((r) => r.items as RoutineItem[]).find((item) => item.exerciseId === incoming.id);
  const last = previous.get(incoming.id);
  const noLoad = incoming.modality === "calisthenics" || incoming.modality === "cardio";
  const values = {
    exercise_id: incoming.id, stopped_early: false, position: front, rest_seconds: incoming.restSeconds,
    target_sets: incoming.modality === "cardio" ? 1 : open ? 0 : target?.sets ?? incoming.defaultSets,
    target_reps: target?.reps ?? last?.reps ?? incoming.defaultReps,
    target_weight_kg: noLoad ? 0 : last?.weightKg ?? target?.weightKg ?? incoming.defaultWeightKg,
  };
  const protectedIds = new Set((logged.data ?? []).map((r: any) => r.session_exercise_id as string));
  // Salir a correr no reemplaza la sentadilla: un cardio solo ocupa el lugar de otro cardio.
  const candidates = incoming.modality === "cardio" ? session.exercises.filter((e) => e.exercise.modality === "cardio") : session.exercises;
  const replace = open ? null : replacementFor(incoming, candidates, protectedIds);
  let id = replace?.id;
  if (replace) {
    // Solo se reemplaza una fila sin series. La rutina guardada queda intacta.
    const { error } = await supabase.from("session_exercises").update(values).eq("id", replace.id).eq("session_id", session.id);
    if (error) throw new Error(error.message);
  } else {
    const { data, error } = await supabase.from("session_exercises").insert({ ...values, session_id: session.id, user_id: uid }).select("id").single();
    if (error || !data) throw new Error(error?.message ?? "No pude agregar el ejercicio.");
    id = data.id;
  }
  const updated = await loadSession(session.id);
  return { session: updated, exercise: updated.exercises.find((e) => e.id === id)!, replaced: replace?.exercise.name ?? null, knownWeight: noLoad || Boolean(last || target?.weightKg) };
}

/** Saltea todo lo que falta, menos un ejercicio: "este es el último". */
export async function skipOthers(session: Session, keepId: string | null): Promise<Session> {
  const ids = session.exercises.filter((e) => e.id !== keepId && !e.stoppedEarly && (e.targetSets === 0 ? !e.sets.length : e.sets.length < e.targetSets)).map((e) => e.id);
  if (!ids.length) return session;
  const { error } = await supabase.from("session_exercises").update({ stopped_early: true }).in("id", ids).eq("session_id", session.id);
  if (error) throw new Error(error.message);
  return loadSession(session.id);
}

export async function resolvePerformed(text: string, session: Session | null, preferred?: TemplateKey | null): Promise<{ session: Session; exercise: SessionExercise } | null> {
  const incoming = await findReportedExercise(text);
  if (!incoming) return null;
  return activateExercise(session ?? await createOpenSession("Entrenamiento libre"), incoming, preferred);
}

export async function recordPerformed(session: Session, exercise: SessionExercise, sets: number, reps: number, weightKg: number, options: { repsPerSet?: number[]; estimated?: boolean; warmup?: boolean; durationSeconds?: number; distanceKm?: number; route?: CardioPoint[] } = {}): Promise<Session> {
  const uid = await ensureAuth();
  const base = exercise.sets.length;
  const { error } = await supabase.from("sets").insert(Array.from({ length: sets }, (_, i) => ({
    user_id: uid, session_exercise_id: exercise.id, set_number: base + i + 1, reps: options.repsPerSet?.[i] ?? reps,
    is_estimated: options.estimated ?? false, is_warmup: options.warmup ?? false,
    weight_kg: exercise.exercise.modality === "cardio" ? 0 : weightKg,
    ...(options.durationSeconds ? { duration_seconds: options.durationSeconds } : {}), ...(options.distanceKm ? { distance_km: options.distanceKm } : {}), ...(options.route?.length ? { route: options.route } : {}),
  })));
  if (error) throw new Error(error.message);
  const { error: updateError } = await supabase.from("session_exercises").update({
    ...(options.warmup ? { warmup_checked: true, warmup_done: true } : { target_weight_kg: weightKg, target_reps: reps }),
  }).eq("id", exercise.id);
  if (updateError) throw new Error(updateError.message);
  return loadSession(session.id);
}

export async function setWarmupDone(session: Session, id: string, done: boolean): Promise<Session> {
  const { error } = await supabase.from("session_exercises").update({ warmup_checked: true, warmup_done: done }).eq("id", id).eq("session_id", session.id);
  if (error) throw new Error(error.message);
  return loadSession(session.id);
}

export async function setPerformedTarget(session: Session, id: string, count: number): Promise<Session> {
  const exercise = session.exercises.find((e) => e.id === id);
  if (!exercise || count < exercise.sets.length || count < 1 || count > 12) throw new Error("La cantidad debe incluir las series que ya hiciste (máximo 12).");
  const { error } = await supabase.from("session_exercises").update({ target_sets: count }).eq("id", id);
  if (error) throw new Error(error.message);
  return loadSession(session.id);
}

export async function setExerciseTarget(session: Session, id: string, reps: number, weightKg: number): Promise<Session> {
  if (reps < 1 || reps > 100 || weightKg < 0) throw new Error("Revisá las repeticiones y el peso objetivo.");
  const { error } = await supabase.from("session_exercises").update({ target_reps: reps, target_weight_kg: weightKg })
    .eq("id", id).eq("session_id", session.id);
  if (error) throw new Error(error.message);
  return loadSession(session.id);
}

/** Vacía la rutina elegida y conserva todas las series ya registradas. */
export async function resetSavedRoutine(key: TemplateKey, session: Session | null): Promise<Session | null> {
  const uid = await ensureAuth();
  const { error } = await supabase.from("user_routines").upsert({ user_id: uid, key, title: "Rutina vacía", items: [], updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  if (!session) return null;
  const ids = session.exercises.map((e) => e.id);
  const { data: logged, error: loggedError } = ids.length
    ? await supabase.from("sets").select("session_exercise_id").in("session_exercise_id", ids)
    : { data: [], error: null };
  if (loggedError) throw new Error(loggedError.message);
  const protectedIds = new Set((logged ?? []).map((r) => r.session_exercise_id));
  const pending = session.exercises.filter((e) => !protectedIds.has(e.id)).map((e) => e.id);
  if (pending.length) {
    const { error: deleteError } = await supabase.from("session_exercises").delete().eq("session_id", session.id).in("id", pending);
    if (deleteError) throw new Error(deleteError.message);
  }
  for (const e of session.exercises.filter((e) => e.sets.length)) {
    const { error: updateError } = await supabase.from("session_exercises").update({ target_sets: e.sets.length }).eq("id", e.id);
    if (updateError) throw new Error(updateError.message);
  }
  return loadSession(session.id);
}
