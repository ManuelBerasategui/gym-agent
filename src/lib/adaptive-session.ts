import { supabase } from "@/lib/supabase";
import { ensureAuth, loadSession } from "@/lib/gym";
import { matchCatalog, primaryMuscle, replacementFor } from "@/lib/adaptive";
import type { Exercise, RoutineItem, Session, SessionExercise, TemplateKey } from "@/types/gym";

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function findReportedExercise(text: string): Promise<Exercise | null> {
  const { data: catalog, error } = await supabase.from("exercises").select("*");
  if (error) throw new Error(error.message);
  const exercises: Exercise[] = (catalog ?? []).map((r: any) => ({ id: r.id, name: r.name, muscleGroup: r.muscle_group,
    swapGroup: r.swap_group, defaultSets: r.default_sets, defaultReps: r.default_reps, defaultWeightKg: Number(r.default_weight_kg),
    restSeconds: r.rest_seconds, aliases: r.aliases ?? [], modality: r.modality, equipment: r.equipment }));
  return matchCatalog(text, exercises);
}

export async function resolvePerformed(text: string, session: Session | null, preferred?: TemplateKey | null): Promise<{ session: Session; exercise: SessionExercise; planned: boolean } | null> {
  const uid = await ensureAuth();
  const [incoming, { data: routines, error: routineError }] = await Promise.all([
    findReportedExercise(text), supabase.from("user_routines").select("key,items").eq("user_id", uid),
  ]);
  if (routineError) throw new Error(routineError.message);
  if (!incoming) return null;
  const ordered = [...(routines ?? [])].sort((a, b) => Number(b.key === preferred) - Number(a.key === preferred));
  const matches = ordered.flatMap((r) => (r.items as RoutineItem[]).filter((i) => i.exerciseId === incoming.id));
  const target = matches[0];
  let sid = session?.id;
  if (!sid) {
    const { data, error } = await supabase.from("sessions").insert({ user_id: uid, title: "Entrenamiento libre" }).select("id").single();
    if (error || !data) throw new Error(error?.message ?? "No pude iniciar el entrenamiento.");
    sid = data.id;
    session = await loadSession(sid!);
  }
  const existing = session!.exercises.find((e) => e.exercise.id === incoming.id);
  const planned = Boolean(target || (existing && existing.sets.length > 0 && existing.targetSets > 0));
  const targetSets = target?.sets ?? (planned ? existing!.targetSets : incoming.modality === "cardio" ? 1 : 0);
  const values = { exercise_id: incoming.id, target_sets: targetSets, stopped_early: false, target_reps: target?.reps ?? existing?.targetReps ?? incoming.defaultReps,
    target_weight_kg: target?.weightKg ?? existing?.targetWeightKg ?? 0, rest_seconds: incoming.restSeconds };
  let id: string;
  if (existing) {
    id = existing.id;
    const { error } = await supabase.from("session_exercises").update(values).eq("id", id);
    if (error) throw new Error(error.message);
  } else {
    // La vista de sesión omite las entradas en calor. También hay que conservarlas.
    const ids = session!.exercises.map((e) => e.id);
    const { data: logged, error: loggedError } = ids.length
      ? await supabase.from("sets").select("session_exercise_id").in("session_exercise_id", ids)
      : { data: [], error: null };
    if (loggedError) throw new Error(loggedError.message);
    const protectedIds = new Set((logged ?? []).map((r) => r.session_exercise_id));
    const replace = replacementFor(incoming, session!.exercises, protectedIds);
    if (replace) {
      // Solo reemplazamos una fila sin series. La rutina general queda intacta.
      const { error } = await supabase.from("session_exercises").update(values).eq("id", replace.id).eq("session_id", sid!);
      if (error) throw new Error(error.message);
      id = replace.id;
    } else {
      const position = Math.max(0, ...session!.exercises.map((e) => e.position)) + 1;
      const { data, error } = await supabase.from("session_exercises").insert({ ...values, session_id: sid!, user_id: uid, position }).select("id").single();
      if (error || !data) throw new Error(error?.message ?? "No pude agregar el ejercicio.");
      id = data.id;
    }
  }
  // La posición activa queda primero entre los pendientes, también al recargar la app.
  const selected = session!.exercises.find((e) => e.id === id);
  const firstPosition = Math.min(0, ...session!.exercises.map((e) => e.position));
  if (!selected || selected.position > firstPosition) {
    const { error } = await supabase.from("session_exercises").update({ position: firstPosition - 1 }).eq("id", id);
    if (error) throw new Error(error.message);
  }
  const updated = await loadSession(sid!);
  return { session: updated, exercise: updated.exercises.find((e) => e.id === id)!, planned };
}

export async function recordPerformed(session: Session, exercise: SessionExercise, sets: number, reps: number, weightKg: number, options: { repsPerSet?: number[]; estimated?: boolean } = {}): Promise<Session> {
  const uid = await ensureAuth();
  const base = exercise.sets.length;
  const { error } = await supabase.from("sets").insert(Array.from({ length: sets }, (_, i) => ({
    user_id: uid, session_exercise_id: exercise.id, set_number: base + i + 1, reps: options.repsPerSet?.[i] ?? reps,
    is_estimated: options.estimated ?? false,
    weight_kg: exercise.exercise.modality === "calisthenics" || exercise.exercise.modality === "cardio" ? 0 : weightKg,
  })));
  if (error) throw new Error(error.message);
  const { error: updateError } = await supabase.from("session_exercises").update({ target_weight_kg: weightKg, target_reps: reps }).eq("id", exercise.id);
  if (updateError) throw new Error(updateError.message);
  return loadSession(session.id);
}

/** Confirma el cambio de ejercicio y mantiene el objetivo original para la próxima sesión. */
export async function finishForSwitch(session: Session, id: string, completed: boolean): Promise<Session> {
  const exercise = session.exercises.find((e) => e.id === id);
  if (!exercise) throw new Error("No encontré el ejercicio anterior.");
  const last = exercise.sets.at(-1);
  if (completed && exercise.targetSets > exercise.sets.length) {
    return recordPerformed(session, exercise, exercise.targetSets - exercise.sets.length,
      last?.reps ?? exercise.targetReps, last?.weightKg ?? exercise.targetWeightKg, { estimated: true });
  }
  const { error } = await supabase.from("session_exercises").update({
    stopped_early: !completed, ...(completed && !exercise.targetSets ? { target_sets: exercise.sets.length } : {}),
  }).eq("id", id);
  if (error) throw new Error(error.message);
  return loadSession(session.id);
}

/** Reorganiza únicamente los pendientes de hoy al cambiar de grupo. */
export async function replanAfterSwitch(session: Session, incoming: Exercise): Promise<Session> {
  const uid = await ensureAuth();
  const [{ data: routines, error: routineError }, { data: logs, error: logError }] = await Promise.all([
    supabase.from("user_routines").select("items").eq("user_id", uid),
    supabase.from("sets").select("session_exercise_id").in("session_exercise_id", session.exercises.map((e) => e.id)),
  ]);
  if (routineError || logError) throw new Error(routineError?.message ?? logError?.message);
  const protectedIds = new Set((logs ?? []).map((s) => s.session_exercise_id));
  const saved = (routines ?? []).map((r) => r.items as RoutineItem[]).find((items) => items.some((i) => i.exerciseId === incoming.id));
  const savedIds = saved ? new Set(saved.map((i) => i.exerciseId)) : null;
  const drop = session.exercises.filter((e) => !e.stoppedEarly && !protectedIds.has(e.id) && e.exercise.id !== incoming.id &&
    (savedIds ? !savedIds.has(e.exercise.id) : primaryMuscle(e.exercise) !== primaryMuscle(incoming))).map((e) => e.id);
  if (drop.length) {
    const { error } = await supabase.from("session_exercises").delete().eq("session_id", session.id).in("id", drop);
    if (error) throw new Error(error.message);
  }
  const kept = session.exercises.filter((e) => !drop.includes(e.id));
  const missing = (saved ?? []).filter((i) => !kept.some((e) => e.exercise.id === i.exerciseId));
  if (missing.length) {
    const { data: catalog, error: catalogError } = await supabase.from("exercises").select("id,rest_seconds").in("id", missing.map((i) => i.exerciseId));
    if (catalogError) throw new Error(catalogError.message);
    const position = Math.max(0, ...kept.map((e) => e.position));
    const { error } = await supabase.from("session_exercises").insert(missing.map((i, n) => ({
      session_id: session.id, user_id: uid, exercise_id: i.exerciseId, position: position + n + 1,
      target_sets: i.sets, target_reps: i.reps, target_weight_kg: i.weightKg ?? 0,
      rest_seconds: catalog?.find((e) => e.id === i.exerciseId)?.rest_seconds ?? 90,
    })));
    if (error) throw new Error(error.message);
  }
  return loadSession(session.id);
}

export async function setPerformedTarget(session: Session, id: string, count: number): Promise<Session> {
  const exercise = session.exercises.find((e) => e.id === id);
  if (!exercise || count < exercise.sets.length || count < 1 || count > 12) throw new Error("La cantidad debe incluir las series que ya hiciste (máximo 12).");
  const { error } = await supabase.from("session_exercises").update({ target_sets: count }).eq("id", id);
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
