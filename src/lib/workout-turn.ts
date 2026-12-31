// Lo que se dice mientras se entrena: qué ejercicio hago, qué serie hice, cuál es el último, terminé.
// Las frases claras se resuelven acá al instante. Las preguntas y lo que no se entiende van a la IA (null).
import { supabase } from "@/lib/supabase";
import { durationLabel } from "@/lib/cardio";
import { effortLabel, effortUnit, isTimed } from "@/lib/effort";
import { ensureAuth } from "@/lib/gym";
import { argDate } from "@/lib/schedule-model";
import { loadSession, swapExercise } from "@/lib/gym";
import { wordsToDigits } from "@/lib/voice";
import { getPrefs, startSession } from "@/lib/plan";
import { BUILDING_TITLE, FREE_TITLE, currentSessionExercise, doneToday, findExercise, isExerciseDone, isOpenSession, plainExercise, reportsExercise, shouldAskWarmup, WARMUP_QUESTION } from "@/lib/adaptive";
import { activateExercise, createOpenSession, loadCatalog, recordPerformed, setWarmupDone, skipOthers } from "@/lib/adaptive-session";
import { closeWorkout, savedRoutineText } from "@/lib/workout-close";
import { exerciseTip } from "@/lib/day-plan";
import { finishIntent, isAboutPlan, isAsPlanned, isLastExercise, isNo, isQuestion, isRepeat, isStarting, isUndo, isYes, parseSetAnswer, parseSpokenSet, splitDoneAndNext, unknownWords, type SpokenSet } from "@/lib/workout-parse";
import { EMPTY_CHAT } from "@/types/gym";
import type { ChatState, Session, SessionExercise, SetLog, VoiceEntry } from "@/types/gym";
import type { ChatContext, ChatResult } from "@/lib/chat";

const kg = (n: number) => String(n).replace(".", ",");
const isNoLoad = (e: SessionExercise) => e.exercise.modality === "calisthenics" || e.exercise.modality === "cardio";

const amount = (e: SessionExercise, reps: number, weightKg: number, extra: Pick<SpokenSet, "durationSeconds" | "distanceKm"> = {}) => effortLabel(e.exercise, { reps, weightKg, durationSeconds: extra.durationSeconds, distanceKm: extra.distanceKm });
const metrics = (set: SetLog) => ({ durationSeconds: set.durationSeconds ?? undefined, distanceKm: set.distanceKm ?? undefined });

/** Pasa lo dicho a la medida del ejercicio: minutos en cardio, segundos en los que se aguantan. */
function measure(e: SessionExercise, spoken: SpokenSet): SpokenSet {
  const { durationSeconds: seconds, distanceKm } = spoken;
  if (e.exercise.modality === "cardio") return seconds ? { ...spoken, reps: Math.max(1, Math.round(seconds / 60)), repsPerSet: undefined }
    : distanceKm && spoken.reps !== null && Math.abs(spoken.reps - distanceKm) < 0.01 ? { ...spoken, reps: null } : spoken;
  if (isTimed(e.exercise)) return { ...spoken, distanceKm: undefined, durationSeconds: undefined, reps: seconds && !spoken.repsPerSet ? Math.min(1000, seconds) : spoken.reps };
  return { ...spoken, distanceKm: undefined, durationSeconds: undefined };
}

/** Kilos de lastre en ejercicios con el propio cuerpo: solo si lo dijo o si la serie anterior lo tenía. */
function ballast(e: SessionExercise, spoken: SpokenSet, text: string): number {
  if (e.exercise.modality !== "calisthenics") return 0;
  const t = plainExercise(text);
  if (/\bsin (?:peso|lastre|carga|nada)\b/.test(t)) return 0;
  if (spoken.weightKg !== null && (/\b(kilos?|kgs?|lastre|chaleco)\b|\d ?kg/.test(t) || isRepeat(text))) return spoken.weightKg;
  return e.sets.at(-1)?.weightKg ?? 0;
}

function lastLogged(session: Session): { exercise: SessionExercise; set: SetLog } | null {
  return session.exercises.flatMap((exercise) => exercise.sets.map((set) => ({ exercise, set })))
    .sort((a, b) => b.set.createdAt.localeCompare(a.set.createdAt) || b.set.setNumber - a.set.setNumber)[0] ?? null;
}

async function closedToday(): Promise<boolean> {
  const { data } = await supabase.from("sessions").select("id,session_exercises!inner(sets!inner(id))").eq("user_id", await ensureAuth()).eq("session_date", argDate()).eq("status", "finished").limit(1);
  return Boolean(data?.length);
}

/** Sesión de hoy: la de la rutina si hay una para hoy; si no, una abierta que se arma sobre la marcha. */
async function openToday(ctx: ChatContext): Promise<Session> {
  if (ctx.session) return ctx.session;
  // Si ya cerró el entrenamiento de hoy, lo que siga es aparte: no se vuelve a cargar la misma rutina.
  if (await closedToday()) return createOpenSession(FREE_TITLE);
  if (ctx.brief.activity) return startSession();
  if (ctx.brief.templateKey && !ctx.brief.isRestDay) return startSession(ctx.brief.templateKey);
  const prefs = await getPrefs();
  return createOpenSession(Object.values(prefs.plan).some(Boolean) ? FREE_TITLE : BUILDING_TITLE);
}

export async function closeReply(session: Session): Promise<ChatResult> {
  const { summary, routine } = await closeWorkout(session);
  const saved = routine ? ` ${savedRoutineText(routine)}` : "";
  const count = summary.exercises.length;
  return {
    reply: summary.totalSets ? `Listo, cerré el entrenamiento: ${summary.totalSets} ${summary.totalSets === 1 ? "serie" : "series"} en ${count} ${count === 1 ? "ejercicio" : "ejercicios"}.${saved}` : "Listo, cerré el entrenamiento. No quedó ninguna serie anotada.",
    state: EMPTY_CHAT, session, finished: true,
  };
}

async function updateExercise(session: Session, id: string, values: Record<string, unknown>): Promise<Session> {
  const { error } = await supabase.from("session_exercises").update(values).eq("id", id).eq("session_id", session.id);
  if (error) throw new Error(error.message);
  return loadSession(session.id);
}

async function undoLast(session: Session): Promise<ChatResult> {
  const last = lastLogged(session);
  if (!last) return { reply: "Todavía no hay ninguna serie para borrar.", state: EMPTY_CHAT, session };
  const { error } = await supabase.from("sets").delete().eq("id", last.set.id);
  if (error) throw new Error(error.message);
  return { reply: `Borré la última serie de ${last.exercise.exercise.name} (${amount(last.exercise, last.set.reps, last.set.weightKg, metrics(last.set))}).`, state: EMPTY_CHAT, session: await loadSession(session.id) };
}

async function correctSet(session: Session, e: SessionExercise, set: SetLog, said: SpokenSet, text = ""): Promise<ChatResult> {
  const spoken = measure(e, said), timeChanged = spoken.reps !== null;
  const reps = spoken.reps ?? set.reps, weight = e.exercise.modality === "cardio" ? 0 : isNoLoad(e) ? (/\b(kilos?|kgs?|lastre|chaleco)\b/.test(plainExercise(text)) ? spoken.weightKg ?? set.weightKg : set.weightKg) : spoken.weightKg ?? set.weightKg;
  const extra = { durationSeconds: spoken.durationSeconds ?? (timeChanged ? undefined : set.durationSeconds ?? undefined), distanceKm: spoken.distanceKm ?? set.distanceKm ?? undefined };
  const { error } = await supabase.from("sets").update({ reps, weight_kg: weight, is_estimated: false, duration_seconds: extra.durationSeconds ?? null, distance_km: extra.distanceKm ?? null }).eq("id", set.id);
  if (error) throw new Error(error.message);
  const updated = await updateExercise(session, e.id, { target_reps: reps, target_weight_kg: weight });
  return { reply: `Corregido: serie ${set.setNumber} de ${e.exercise.name}, ${amount(e, reps, weight, extra)}.`, state: EMPTY_CHAT, session: updated };
}

/** Pide los datos de la entrada en calor. Se guardan aparte: no cuentan como serie ni cambian el peso de trabajo. */
function askWarmupDetails(session: Session, e: SessionExercise, known: { reps: number | null; weightKg: number | null } = { reps: null, weightKg: null }, sets = 1): ChatResult {
  const noLoad = isNoLoad(e), weightKg = noLoad ? 0 : known.weightKg;
  const pending: VoiceEntry = { transcript: "entrada en calor", exerciseName: e.exercise.name, sessionExerciseId: e.id, sets, reps: known.reps, weightKg,
    missing: [...(known.reps === null ? ["reps" as const] : []), ...(weightKg === null ? ["weight" as const] : [])], assumed: [], isWarmup: true };
  const each = e.exercise.equipment === "dumbbell" ? " en cada mancuerna" : "";
  const question = known.reps === null && weightKg === null ? `¿Cuántas repeticiones y con cuánto peso${each}?` : known.reps === null ? "¿Cuántas repeticiones?" : `¿Con cuántos kilos${each}?`;
  return { reply: `Entrada en calor de ${e.exercise.name}. ${question}`, state: { ...EMPTY_CHAT, pending, asking: "set_details" }, session };
}

/** Corrige o borra la última entrada en calor, cuando todavía no hay series. */
async function editWarmup(session: Session, change: SpokenSet | null): Promise<ChatResult | null> {
  const e = session.exercises.find((x) => x.warmupDone);
  if (!e || lastLogged(session)) return null;
  const { data } = await supabase.from("sets").select("id,reps,weight_kg").eq("session_exercise_id", e.id).eq("is_warmup", true).order("created_at", { ascending: false }).limit(1);
  const set = data?.[0];
  if (!set) return null;
  if (!change) {
    const { error } = await supabase.from("sets").delete().eq("id", set.id);
    if (error) throw new Error(error.message);
    return { reply: "Borré la entrada en calor.", state: EMPTY_CHAT, session: await loadSession(session.id) };
  }
  const reps = change.reps ?? set.reps, weight = isNoLoad(e) ? 0 : change.weightKg ?? Number(set.weight_kg);
  const { error } = await supabase.from("sets").update({ reps, weight_kg: weight }).eq("id", set.id);
  if (error) throw new Error(error.message);
  return { reply: `Corregido: entrada en calor, ${amount(e, reps, weight)}.`, state: EMPTY_CHAT, session: await loadSession(session.id) };
}

/** Qué decir después de anotar, según lo que falta. */
function afterRecording(session: Session, id: string, ack: string): ChatResult {
  const e = session.exercises.find((x) => x.id === id)!;
  if (!isExerciseDone(e)) return { reply: ack, state: EMPTY_CHAT, session };
  if (isOpenSession(session)) {
    // Sin rutina armada, el día termina cuando él lo dice. A partir del tercer ejercicio se le puede preguntar.
    const next = currentSessionExercise(session);
    if (next && !next.sets.length) return { reply: `${ack} Sigue ${next.exercise.name}.`, state: EMPTY_CHAT, session };
    if (doneToday(session).length >= 3) return { reply: `${ack} ¿Terminaste por hoy o seguimos con otro?`, state: { ...EMPTY_CHAT, asking: "finish_confirm" }, session };
    if (e.exercise.modality === "cardio") return { reply: ack, state: EMPTY_CHAT, session };
    return { reply: `${ack} ${e.stoppedEarly ? "¿Con cuál seguimos?" : "¿Hacés otra o pasamos a otro ejercicio?"}`, state: EMPTY_CHAT, session };
  }
  const next = currentSessionExercise(session);
  return next ? { reply: `${ack} Ejercicio completo, sigue ${next.exercise.name}.`, state: EMPTY_CHAT, session }
    : { reply: `${ack} Era lo último de hoy. ¿Cerramos el entrenamiento?`, state: { ...EMPTY_CHAT, asking: "finish_confirm" }, session };
}

async function record(session: Session, e: SessionExercise, said: SpokenSet, text: string, replaced: string | null = null): Promise<ChatResult> {
  const spoken = measure(e, said);
  const done = e.sets.length, last = e.sets.at(-1), noLoad = isNoLoad(e), cardio = e.exercise.modality === "cardio";
  const warmup = /\b(entrada en calor|entre en calor|calentamiento|serie de aproximacion)\b/.test(plainExercise(text));
  const hasData = spoken.reps !== null || spoken.weightKg !== null;
  let count = spoken.sets ?? 1;
  if (spoken.ordinal !== null) {
    if (spoken.ordinal <= done) {
      const set = e.sets[spoken.ordinal - 1];
      if (hasData && ((spoken.reps ?? set.reps) !== set.reps || (!noLoad && (spoken.weightKg ?? set.weightKg) !== set.weightKg))) return correctSet(session, e, set, spoken, text);
      return { reply: `Esa ya la tenía anotada: serie ${spoken.ordinal} de ${e.exercise.name}, ${amount(e, set.reps, set.weightKg, metrics(set))}.`, state: EMPTY_CHAT, session };
    }
    count = spoken.ordinal - done;
  } else if (spoken.total && spoken.sets !== null) {
    count = spoken.sets - done;
    if (count <= 0) return { reply: `Ya tenía anotadas las ${done} series de ${e.exercise.name}.`, state: EMPTY_CHAT, session };
  }
  count = cardio ? 1 : Math.max(1, Math.min(12, count));
  // Solo se completa con lo planeado si el plan es real: viene de su rutina o ya lo hizo antes.
  const trusted = !warmup && (!isOpenSession(session) || Boolean(e.previous));
  const planned = isAsPlanned(text) || trusted;
  const sayCount = spoken.sets !== null || spoken.ordinal !== null || /\bserie\b/.test(plainExercise(text)) || isAsPlanned(text);
  const reps = spoken.reps ?? (warmup || cardio && !isAsPlanned(text) ? null : last ? e.targetReps : (planned && sayCount && spoken.weightKg === null ? e.targetReps : null));
  const weight = noLoad ? ballast(e, spoken, text) : spoken.weightKg ?? (warmup ? null : last ? e.targetWeightKg : (planned && e.targetWeightKg > 0 ? e.targetWeightKg : null));
  if (warmup && (reps === null || weight === null)) return askWarmupDetails(session, e, { reps, weightKg: weight }, count);
  if (reps === null || weight === null) {
    const pending: VoiceEntry = { transcript: text, exerciseName: e.exercise.name, sessionExerciseId: e.id, sets: count, reps, weightKg: weight,
      missing: [...(reps === null ? ["reps" as const] : []), ...(weight === null ? ["weight" as const] : [])], assumed: [], isWarmup: false, distanceKm: spoken.distanceKm };
    const each = e.exercise.equipment === "dumbbell" ? " en cada mancuerna" : "";
    const question = cardio ? `${spoken.distanceKm ? `Bien, ${kg(spoken.distanceKm)} km. ¿En cuánto tiempo?` : `¿Cuánto tiempo hiciste de ${e.exercise.name}?`}`
      : isTimed(e.exercise) && reps === null ? `¿Cuántos segundos aguantaste en ${e.exercise.name}?`
      : reps === null && weight === null ? `¿Cuántas repeticiones hiciste en ${e.exercise.name} y con cuánto peso${each}?`
      : reps === null ? `¿Cuántas repeticiones hiciste en ${e.exercise.name}?` : `¿Con cuántos kilos${each} hiciste ${e.exercise.name}?`;
    return { reply: question, state: { ...EMPTY_CHAT, pending, asking: "set_details" }, session };
  }
  const estimated = !warmup && (spoken.reps === null || (!noLoad && spoken.weightKg === null));
  let updated = await recordPerformed(session, e, count, reps, weight, { repsPerSet: spoken.repsPerSet, estimated: spoken.reps === null, warmup, durationSeconds: spoken.durationSeconds, distanceKm: spoken.distanceKm });
  if (warmup) return { reply: `Anoté la entrada en calor: ${count > 1 ? `${count} de ` : ""}${amount(e, reps, weight)}. No cuenta como serie. ${done ? "Seguimos." : "Avisame cuando hagas la primera."}`, state: EMPTY_CHAT, session: updated };
  const total = done + count;
  if (e.targetSets > 0 && total > e.targetSets) updated = await updateExercise(updated, e.id, { target_sets: Math.min(12, total) });
  const target = Math.max(total, e.targetSets);
  const detail = spoken.repsPerSet ? `${spoken.repsPerSet.join(", ")} ${effortUnit(e.exercise)}${weight ? ` con ${kg(weight)} kg` : ""}` : amount(e, reps, weight, spoken);
  const which = cardio ? e.exercise.name : count > 1 ? `${count} series de ${e.exercise.name}` : e.targetSets > 0 ? `serie ${total} de ${target} de ${e.exercise.name}` : `serie ${total} de ${e.exercise.name}`;
  const assumed = estimated ? (last && last.reps === reps && last.weightKg === weight ? ", igual que la anterior. Si fue distinto, decime." : ", lo planeado. Si fue distinto, decime.") : ".";
  return afterRecording(updated, e.id, `Anoté ${which}: ${detail}${assumed}${replaced ? ` Va en lugar de ${replaced}.` : ""}`);
}

/**
 * `force`: la IA no está disponible, así que se resuelve con lo que se entendió aunque queden palabras sueltas.
 */
export async function workoutTurn(raw: string, state: ChatState, ctx: ChatContext, force = false): Promise<ChatResult | null> {
  const text = raw, t = plainExercise(text);
  const question = isQuestion(text);
  if (question) return null;
  let session = ctx.session;

  if (state.asking === "warmup_confirm" && session) {
    const e = currentSessionExercise(session);
    const no = !/\d/.test(wordsToDigits(text)) && (/^(no|nop|nah|todavia no)\b/.test(t) || /\b(sin entrada|directo|ya entre en calor|ya hice)\b/.test(t));
    if (e && no) return { reply: `Dale, directo con ${e.exercise.name}. Avisame cuando hagas la primera serie.`, state: EMPTY_CHAT, session: await setWarmupDone(session, e.id, false) };
    const yes = isYes(text) || /^si\b/.test(t) || /\bcalor\b/.test(t);
    // "10 con 20", sin más, contesta la pregunta. "Hice 10 con 40" ya es una serie de trabajo.
    const data = parseSetAnswer(text, isNoLoad(e ?? session.exercises[0]), { reps: true, weight: true });
    const bare = (data.reps !== null || data.weightKg !== null) && !reportsExercise(text) && (data.sets ?? 1) === 1;
    if (e && (yes || bare) && !findExercise(text, await loadCatalog(), session)) return yes && data.reps === null && data.weightKg === null ? askWarmupDetails(session, e)
      : record(session, e, { ...data, ordinal: null, total: false }, `${text} entrada en calor`);
  }
  if (state.asking === "finish_confirm" && session) {
    // "Sí, seguimos con otro" es seguir, no cerrar.
    const go = /\b(segui|seguir|seguimos|sigamos|sigo|otro ejercicio|con otro|otro mas|me falta\w*|todavia no)\b/.test(t) && !/\bno (?:sigo|seguimos|quiero seguir)\b/.test(t);
    if ((go && !findExercise(text, await loadCatalog(), session) && !reportsExercise(text)) || isNo(text)) return { reply: "Dale, seguimos. ¿Qué ejercicio hacés ahora?", state: EMPTY_CHAT, session };
    if (isYes(text)) return closeReply(session);
  }
  if (state.asking === "building_first" && session && isYes(text)) return { reply: "¿Con qué ejercicio arrancás?", state, session };

  const catalog = await loadCatalog();
  const found = findExercise(text, catalog, session);
  const performed = reportsExercise(text);
  const spoken = parseSpokenSet(text);
  // "Hice 8" son repeticiones; con peso, un número chico podría ser la cantidad de series y se pregunta.
  const onlyNumber = wordsToDigits(text).trim().match(/^(?:hice|saque|meti)\s+(\d{1,2})$/), now = session && currentSessionExercise(session);
  if (onlyNumber && now && spoken.reps === null && spoken.sets === null && spoken.ordinal === null && +onlyNumber[1] > 0 && (isNoLoad(now) || +onlyNumber[1] > 5)) { spoken.reps = +onlyNumber[1]; spoken.weightKg = null; }
  // "Hice 15 dominadas": sin carga, el número antes del nombre son repeticiones.
  if (found && performed && spoken.reps === null && spoken.sets === null && !spoken.durationSeconds && found.exercise.modality === "calisthenics" && !isTimed(found.exercise)) {
    const first = wordsToDigits(text).match(/\b(\d{1,3})\s+(?!series?\b|kilos?\b|kgs?\b|km\b|de\b)[a-z]/);
    if (first && +first[1] > 0) { spoken.reps = +first[1]; if (spoken.weightKg === +first[1]) spoken.weightKg = null; }
  }
  const hasData = spoken.reps !== null || spoken.weightKg !== null || spoken.durationSeconds !== undefined || spoken.distanceKm !== undefined;

  if (session && !found && /\b(ocupad[ao]|hay gente|hay cola)\b/.test(t)) {
    const busy = currentSessionExercise(session);
    if (busy) { const r = await swapExercise(busy.id); return { reply: r.message, state: EMPTY_CHAT, session: r.session }; }
  }

  // Último ejercicio del día: lo que falta sale de la sesión de hoy (la rutina guardada no cambia).
  if (session && isLastExercise(text)) {
    let keep = currentSessionExercise(session);
    if (found) { const a = await activateExercise(session, found.exercise, ctx.brief.templateKey); session = a.session; keep = a.exercise; }
    if (!keep) return { reply: "¿Cerramos el entrenamiento?", state: { ...EMPTY_CHAT, asking: "finish_confirm" }, session };
    const removed = session.exercises.filter((e) => e.id !== keep!.id && !isExerciseDone(e) && !e.sets.length).map((e) => e.exercise.name);
    session = await skipOthers(session, keep.id);
    keep = session.exercises.find((e) => e.id === keep!.id)!;
    const prefix = `Dale, ${keep.exercise.name} es el último.${removed.length ? ` Saqué de hoy ${removed.join(" y ")}.` : ""}`;
    if (!performed || !hasData) return { reply: `${prefix} Cuando lo termines, cerramos.`, state: EMPTY_CHAT, session };
    const r = await record(session, keep, spoken, text);
    return { ...r, reply: `${prefix} ${r.reply}` };
  }

  const finish = session && !found ? finishIntent(text) : null;
  if (session && finish === "firm") {
    if (!lastLogged(session)) return { reply: "Hoy no anotaste ninguna serie. ¿Cierro el entrenamiento igual?", state: { ...EMPTY_CHAT, asking: "finish_confirm" }, session };
    return closeReply(session);
  }
  if (session && finish === "ask") {
    const left = session.exercises.filter((e) => !isExerciseDone(e) && !(isOpenSession(session) && e.sets.length)).map((e) => e.exercise.name);
    if (!left.length && !isOpenSession(session)) return closeReply(session);
    return { reply: `¿Cerramos el entrenamiento de hoy?${left.length ? ` Queda sin hacer: ${left.join(", ")}.` : ""}`, state: { ...EMPTY_CHAT, asking: "finish_confirm" }, session };
  }

  // Respuesta al dato que faltaba de una serie.
  if (state.asking === "set_details" && state.pending && session) {
    const e = session.exercises.find((x) => x.id === state.pending!.sessionExerciseId);
    const sameExercise = !found || found.exercise.id === e?.exercise.id;
    if (e && state.pending.isWarmup && !/\d/.test(wordsToDigits(text)) && /\b(no se|no me acuerdo|ni idea|no importa|no lo anotes|no la anotes|salte\w*|deja|dejalo)\b/.test(t))
      return { reply: "Dale, no la anoto. Avisame cuando hagas la primera serie.", state: EMPTY_CHAT, session: await setWarmupDone(session, e.id, true) };
    if (e && sameExercise && (!isStarting(text) || state.pending.isWarmup) && !isUndo(text)) {
      const needs = { reps: state.pending.reps === null, weight: state.pending.weightKg === null };
      const answer = parseSetAnswer(text, isNoLoad(e), needs);
      if (state.pending.isWarmup && answer.weightKg === null && /\bsin (?:peso|carga|nada)\b/.test(t)) answer.weightKg = 0;
      if (answer.durationSeconds || answer.reps !== null || answer.weightKg !== null || isAsPlanned(text)) {
        return record(session, e, { ...answer, distanceKm: answer.distanceKm ?? state.pending.distanceKm, sets: answer.sets ?? state.pending.sets, total: false, ordinal: null,
          reps: answer.reps ?? state.pending.reps, weightKg: answer.weightKg ?? state.pending.weightKg }, state.pending.isWarmup ? `${text} entrada en calor` : text);
      }
    }
  }

  if (session && isUndo(text) && !hasData) return await editWarmup(session, null) ?? undoLast(session);
  if (session && !found && /\d/.test(wordsToDigits(text)) && /^(no |perdon|en realidad|eran?\b|fueron|corregi|me equivoque)/.test(t)) {
    const last = lastLogged(session);
    const warm = last ? null : await editWarmup(session, parseSetAnswer(text, false, { reps: true, weight: true }));
    if (warm) return warm;
    if (last) return correctSet(session, last.exercise, last.set, parseSetAnswer(text, isNoLoad(last.exercise), { reps: true, weight: true }), text);
  }
  // "Fueron 5 km", después de anotar el tiempo: completa esa actividad en vez de sumar otra.
  if (session && !found && spoken.distanceKm && !spoken.durationSeconds) {
    const last = lastLogged(session);
    if (last?.exercise.exercise.modality === "cardio" && !last.set.distanceKm) return correctSet(session, last.exercise, last.set, { ...spoken, reps: null }, text);
  }
  if (/\bno (?:lo |la )?(?:voy|hice|quiero|hago|pude|llegue|puedo|hay)\b/.test(t)) return null;
  if (session && !found && isRepeat(text) && !hasData) {
    const last = lastLogged(session);
    if (last) return record(session, last.exercise, { ...spoken, sets: spoken.sets ?? 1, reps: last.set.reps, weightKg: last.set.weightKg, ...metrics(last.set) }, text);
  }
  if (!performed && isAboutPlan(text)) return null;

  const parts = splitDoneAndNext(text);
  if (parts && findExercise(parts[1], catalog, session)) {
    const first = await workoutTurn(parts[0], EMPTY_CHAT, ctx, true);
    if (first && first.state.asking !== "set_details") {
      const second = await workoutTurn(parts[1], EMPTY_CHAT, { ...ctx, session: first.session }, true);
      return second ? { ...second, reply: `${first.reply.replace(/ (?:Ejercicio completo, sigue|Era lo último).*$/, "")} ${second.reply}` } : first;
    }
    if (first) return first;
  }

  const unknown = unknownWords(found ? found.rest : t.split(" "));
  if (unknown.length && !force) return null;

  // Cuenta algo que hizo.
  // "Con 7,5 kilos, 10 repeticiones" antes de la primera serie es el objetivo, no una serie hecha.
  const goal = !performed && /^(?:con|a|de)\b/.test(t) && !found && !currentSessionExercise(session)?.sets.length;
  const timedNow = found ? found.exercise : now ? now.exercise : null;
  // "¿Qué hacés?" "Correr 20 minutos": es lo que va a hacer.
  const choosing = state.asking === "building_first" && Boolean(state.dayDraft) && !performed;
  const bareReport = !isStarting(text) && !goal && !choosing && (spoken.reps !== null || Boolean(timedNow && (timedNow.modality === "cardio" || isTimed(timedNow)) && (spoken.durationSeconds || spoken.distanceKm))) && (spoken.sets ?? 1) === 1;
  if (performed || bareReport || (spoken.ordinal !== null && !isStarting(text))) {
    // Con algo cargado para hoy, "hice 12" arranca ese entrenamiento aunque no haya tocado nada.
    if (!found && !session && (!(ctx.brief.templateKey || ctx.brief.activity) || await closedToday())) return performed && force ? { reply: "¿Qué ejercicio hiciste?", state: EMPTY_CHAT, session } : null;
    session = await openToday(ctx);
    let e = found ? null : currentSessionExercise(session) ?? lastLogged(session)?.exercise ?? null;
    // Sin nombrar ejercicio y con uno recién completado, "hice otra" habla de ese y no del siguiente sin empezar.
    if (!found && e && !e.sets.length && spoken.ordinal !== null && spoken.ordinal > 1) e = lastLogged(session)?.exercise ?? e;
    let replaced: string | null = null;
    if (found) { const a = await activateExercise(session, found.exercise, ctx.brief.templateKey); session = a.session; e = a.exercise; replaced = a.replaced; }
    if (!e) return { reply: "¿Qué ejercicio hiciste?", state: EMPTY_CHAT, session };
    // "Hice 20 minutos" estando con pesas: son minutos de otra cosa, no repeticiones.
    if (!found && !isNoLoad(e) && spoken.durationSeconds && spoken.weightKg === null && (spoken.reps === null || spoken.reps === Math.round(spoken.durationSeconds / 60)))
      return { reply: `¿De qué hiciste ${durationLabel(spoken.durationSeconds)}? Por ejemplo: “corrí ${durationLabel(spoken.durationSeconds)}”.`, state: EMPTY_CHAT, session };
    const finishedExercise = /\b(termine|termino|complete|completo|acabe)\b/.test(t) && !hasData && spoken.sets === null && spoken.ordinal === null && !/\bserie\b/.test(t);
    if (finishedExercise && e.sets.length) {
      const updated = isExerciseDone(e) ? session : await updateExercise(session, e.id, { stopped_early: true });
      return afterRecording(updated, e.id, `Dale, ${e.exercise.name} queda con ${e.sets.length} ${e.sets.length === 1 ? "serie" : "series"}.`);
    }
    return record(session, e, spoken, text, replaced);
  }

  // Anuncia lo que va a hacer, o manda solo el nombre: cambia el ejercicio y no anota nada.
  if (found) {
    session = await openToday(ctx);
    const before = currentSessionExercise(session);
    const a = await activateExercise(session, found.exercise, ctx.brief.templateKey);
    session = a.session;
    let e = a.exercise, left = "";
    if (before && before.id !== e.id && before.sets.length && !isExerciseDone(before)) {
      if (before.targetSets > 0) { session = await updateExercise(session, before.id, { stopped_early: true }); left = ` ${before.exercise.name} quedó con ${before.sets.length} de ${before.targetSets} series.`; }
    }
    const values = { ...(spoken.sets && e.exercise.modality !== "cardio" ? { target_sets: Math.min(12, Math.max(e.sets.length, spoken.sets)) } : {}), ...(measure(e, spoken).reps ? { target_reps: measure(e, spoken).reps } : {}), ...(spoken.weightKg !== null && !isNoLoad(e) ? { target_weight_kg: spoken.weightKg } : {}) };
    if (Object.keys(values).length) session = await updateExercise(session, e.id, values);
    e = session.exercises.find((x) => x.id === e.id)!;
    const plan = e.exercise.modality === "cardio" ? measure(e, spoken).reps ? `: ${e.targetReps} minutos` : "" : a.knownWeight || hasData ? `: ${e.targetSets ? `${e.targetSets} series de ` : ""}${amount(e, e.targetReps, e.targetWeightKg)}` : "";
    const same = before?.id === e.id && before.sets.length > 0, made = e.sets.length;
    const tip = made || spoken.weightKg !== null || spoken.reps !== null ? "" : await exerciseTip(e);
    if (shouldAskWarmup(session, e)) return { reply: `Dale, ${e.exercise.name}${plan}.${a.replaced ? ` Va en lugar de ${a.replaced}.` : ""}${left}${tip} ${WARMUP_QUESTION}`, state: { ...EMPTY_CHAT, asking: "warmup_confirm" }, session };
    return { reply: same ? `Seguimos con ${e.exercise.name}${plan}.` : `Dale, ${e.exercise.name}${plan}.${a.replaced ? ` Va en lugar de ${a.replaced}.` : ""}${left}${tip} ${e.exercise.modality === "cardio" ? "Avisame cuando termines, con el tiempo y los km si los sabés." : made ? `Ya llevás ${made} ${made === 1 ? "serie" : "series"}. Avisame cuando hagas la próxima.` : "Avisame cuando hagas la primera serie."}`, state: EMPTY_CHAT, session };
  }
  // "Voy a subir a 10 kilos": ajusta el ejercicio actual.
  const current = currentSessionExercise(session);
  if (session && current && hasData && (goal || isStarting(text))) {
    const updated = await updateExercise(session, current.id, { ...(measure(current, spoken).reps ? { target_reps: measure(current, spoken).reps } : {}), ...(spoken.weightKg !== null && !isNoLoad(current) ? { target_weight_kg: spoken.weightKg } : {}), ...(spoken.sets ? { target_sets: Math.max(current.sets.length, spoken.sets) } : {}) });
    const e = updated.exercises.find((x) => x.id === current.id)!;
    return { reply: `Listo, ${e.exercise.name} queda en ${amount(e, e.targetReps, e.targetWeightKg)}.`, state: EMPTY_CHAT, session: updated };
  }
  return null;
}
