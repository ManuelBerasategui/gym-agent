import { supabase } from "@/lib/supabase";
import { ensureAuth, loadSession, swapExercise, finishSession } from "@/lib/gym";
import { createRoutine, findTodaySession, TEMPLATES } from "@/lib/plan";
import { argDay, daysLabel, detectDays, detectGroup, getRoutine, parseRoutine, routineLine, routineToToday, saveRoutine } from "@/lib/routines";
import { setPrefs } from "@/lib/plan";
import { interpretVoice } from "@/lib/agent";
import { logVoiceEntry, matchExercise, wordsToDigits } from "@/lib/voice";
import type { AgentBoot, ChatMessage, ChatState, DailyBrief, DayKey, ParsedRoutineItem, Routine, Session, TemplateKey, VoiceEntry } from "@/types/gym";
import { EMPTY_CHAT } from "@/types/gym";

const kg = (n: number) => String(n).replace(".", ",");
const clearlyNoLimitations = (text: string) => /^(no|ninguna|ninguno|nada|sin lesiones|sin limitaciones|no tengo lesiones|no tengo limitaciones|no tengo ninguna lesion|no tengo ninguna limitacion)[.!\s,]*$/.test(text.trim());

/** Primer mensaje del agente: propone solo, sin que el usuario escriba. */
export function openingMessages(boot: AgentBoot): ChatMessage[] {
  const b = boot.brief;
  if (b.isRestDay || boot.doneToday) return [{ role: "agent", text: b.headline }];
  const first = b.suggestions[0];
  return [
    { role: "agent", text: `Hoy toca ${b.title.toLowerCase()}. ${b.headline}` },
    ...(first && boot.session ? [{ role: "agent" as const, text: "Contame cuando hagas cada ejercicio, por ejemplo: \"hice 3 series de press banca\"." }] : []),
    ...(!boot.session ? [{ role: "agent" as const, text: "Todavía no cargaste la rutina de hoy. ¿La cargo?" }] : []),
  ];
}

function nextQuestion(e: VoiceEntry): { asking: ChatState["asking"]; text: string } | null {
  if (e.missing.includes("exercise")) return { asking: "exercise", text: "¿Qué ejercicio hiciste?" };
  if (e.missing.includes("weight") && e.missing.includes("reps")) return { asking: "weight", text: `¡Bien ahí! ¿Con cuánto peso y cuántas repeticiones hiciste ${e.exerciseName}?` };
  if (e.missing.includes("weight")) return { asking: "weight", text: `¿Cuánto peso usaste en ${e.exerciseName}? (en kg)` };
  if (e.missing.includes("reps")) return { asking: "reps", text: `¿Cuántas repeticiones hiciste en ${e.exerciseName}?` };
  return null;
}

async function undoLastSet(session: Session): Promise<{ session: Session; text: string }> {
  const ids = session.exercises.map((e) => e.id);
  const { data } = await supabase.from("sets").select("id, reps, weight_kg, session_exercise_id")
    .in("session_exercise_id", ids).order("created_at", { ascending: false }).limit(1);
  const last = data?.[0];
  if (!last) return { session, text: "No hay nada para deshacer todavía." };
  await supabase.from("sets").delete().eq("id", last.id);
  const name = session.exercises.find((e) => e.id === last.session_exercise_id)?.exercise.name ?? "el ejercicio";
  return { session: await loadSession(session.id), text: `Listo, borré la última serie de ${name} (${last.reps} × ${kg(Number(last.weight_kg))} kg).` };
}

export type ChatContext = { session: Session | null; brief: DailyBrief; currentExerciseId?: string };
export type ChatResult = {
  reply: string; state: ChatState; session: Session | null; finished?: boolean;
  /** Rutina que se acaba de guardar (para mostrar "Rutina lista"). routineToday: quedó cargada como el entrenamiento de hoy. */
  routine?: Routine; routineToday?: boolean;
};

async function addExerciseForFreeSession(query: string, session: Session | null): Promise<Session> {
  const parsed = parseRoutine(`${query} 3x10`)[0];
  if (!parsed) throw new Error("No pude identificar ese ejercicio. Decime el nombre como aparece en el catálogo.");
  const uid = await ensureAuth();
  const { data: exercise, error: exerciseError } = await supabase.from("exercises").select("*").eq("name", parsed.name).maybeSingle();
  if (exerciseError || !exercise) throw new Error(exerciseError?.message ?? `No encontré ${parsed.name} en el catálogo.`);
  let active = session ?? await findTodaySession();
  if (!active) {
    const { data, error } = await supabase.from("sessions").insert({ user_id: uid, title: "Entrenamiento libre" }).select("id").single();
    if (error || !data) throw new Error(error?.message ?? "No se pudo iniciar la sesión.");
    active = await loadSession(data.id);
  }
  if (active.exercises.some((item) => item.exercise.id === exercise.id)) return active;
  const { error } = await supabase.from("session_exercises").insert({ session_id: active.id, user_id: uid, exercise_id: exercise.id,
    position: active.exercises.length + 1, target_sets: parsed.sets, target_reps: parsed.reps,
    target_weight_kg: parsed.weightKg ?? exercise.default_weight_kg, rest_seconds: exercise.rest_seconds });
  if (error) throw new Error(error.message);
  return loadSession(active.id);
}

function sessionRoutineDraft(session: Session): ParsedRoutineItem[] {
  return session.exercises.filter((item) => item.sets.length > 0).map((item) => ({ name: item.exercise.name,
    sets: item.sets.length, reps: Math.round(item.sets.reduce((sum, set) => sum + set.reps, 0) / item.sets.length),
    weightKg: item.sets.at(-1)?.weightKg ?? null, known: true }));
}

async function finishEntryAndAsk(entry: VoiceEntry, session: Session): Promise<ChatResult> {
  const result = await finishEntry(entry, session);
  if (!result.session) return result;
  const completed = sessionRoutineDraft(result.session);
  if (completed.length < 3) return result;
  return { ...result, reply: `${result.reply}\n¿Terminaste o vas a hacer otro ejercicio?`, state: { pending: null,
    asking: "session_finish_decision", routineDraft: { items: completed, days: [], today: false, key: detectGroup("", completed) ?? undefined } } };
}

const GROUP_NAMES: Record<TemplateKey, string> = { push: "pecho, hombro y tríceps", pull: "espalda y bíceps", legs: "piernas", full: "cuerpo completo" };

/** Guarda una rutina dictada, la asigna a los días que nombró y, si es para hoy, la deja cargada. */
async function storeRoutine(key: TemplateKey, items: ParsedRoutineItem[], days: DayKey[], today: boolean, session: Session | null): Promise<ChatResult> {
  const routine = await saveRoutine(key, items, days);
  const nextSession = today ? await routineToToday(key) : session;
  const tomorrow = days.includes(argDay(1)) && !today;
  const missingKg = routine.items.filter((i) => !i.weightKg).length;
  const when = today ? "Ya la tenés cargada para hoy en Inicio." : tomorrow ? "Mañana te la dejo lista en Inicio." : routine.days.length ? `Te la voy a cargar ${daysLabel(routine.days)}.` : "Decime qué días la hacés y te la cargo esos días.";
  const reply = `Listo, guardé tu rutina de ${GROUP_NAMES[key]}:\n${routine.items.map((i) => `• ${routineLine(i)}`).join("\n")}\n${when}`
    + (missingKg ? `\nCuando hagas cada ejercicio contame con cuánto peso, así lo voy subiendo.` : "\nSi querés cambiar algo, decímelo o editala en Mi rutina.");
  return { reply, state: EMPTY_CHAT, session: nextSession, routine, routineToday: today };
}

/** Las frases para empezar por un grupo cargan su rutina guardada, sin depender de la interpretación del LLM. */
async function startSavedGroupRoutine(text: string): Promise<ChatResult | null> {
  const normalized = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (!/(\barranco\b|\bempiezo\b|\barrancar\b|\bempezar\b|\bvoy con\b|\bahora hago\b|\bahora arranco\b|\bhoy hago\b|\bhagamos\b|\bquiero arrancar\b|\bquiero empezar\b|\bquiero entrenar\b)/.test(normalized)) return null;
  // Si nombró un ejercicio concreto, se mantiene el flujo de ejercicio individual.
  if (parseRoutine(text).length) return null;
  const key = detectGroup(text);
  if (!key) return null;
  const routine = await getRoutine(key);
  const session = await routineToToday(key);
  const first = session.exercises.find((exercise) => exercise.sets.length < exercise.targetSets);
  const names = routine.items.map((item) => item.name).join(", ");
  return { reply: `Dale, cargué tu rutina de ${routine.title}: ${names}. Arrancá con ${first?.exercise.name ?? routine.items[0]?.name ?? "el primer ejercicio"}; todavía no anoté ninguna serie.`, state: EMPTY_CHAT, session, routine, routineToday: true };
}

/**
 * Un turno de chat. El agente registra, y si falta un dato (peso, reps, ejercicio) lo PREGUNTA.
 * Guardá `state` y pasalo en el siguiente turno; actualizá la UI con `session`.
 */
export async function chatTurn(userText: string, state: ChatState, ctx: ChatContext): Promise<ChatResult> {
  const { session, brief } = ctx;
  const t = userText.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const groupStart = await startSavedGroupRoutine(userText);
  if (groupStart) return groupStart;
  const isAnswer = /\d/.test(wordsToDigits(userText)) || /(lo mismo|lo planeado|el de siempre|el que toca|el sugerido)/.test(t) || state.asking === "exercise";
  const isNewTopic = /(rutina|deshacer|ocupad|que toca|cuantos dias)/.test(t);

  if (!session && /(voy a hacer|ahora hago|ahora voy con|arranco con|empiezo con|hice|meti|complete|termine)/.test(t)) {
    const candidate = parseRoutine(userText)[0];
    if (candidate && candidate.known) {
      const active = await addExerciseForFreeSession(candidate.name, null);
      if (/(hice|meti|complete|termine)/.test(t)) return chatTurn(userText, EMPTY_CHAT, { ...ctx, session: active });
      return { reply: `Sumé ${active.exercises.at(-1)?.exercise.name ?? candidate.name} a esta sesión. Todavía no anoté ninguna serie; contame cuando termines.`, state: EMPTY_CHAT, session: active };
    }
  }
  if (!session && /(voy a hacer|ahora hago|ahora voy con|quiero hacer)/.test(t) && /(pecho|hombro|espalda|pierna|brazo)/.test(t)) {
    return { reply: "Dale, arrancamos una sesión libre. ¿Con qué ejercicio querés empezar?", state: EMPTY_CHAT, session: null };
  }

  if (state.asking === "routine_group" && state.routineDraft?.items.length && session && state.routineDraft.days.length === 0) {
    const key = detectGroup(userText, state.routineDraft.items);
    if (!key) return { reply: "¿La guardo para pecho, espalda, piernas o cuerpo completo?", state, session };
    const saved = await storeRoutine(key, state.routineDraft.items, [], false, session);
    const summary = await finishSession(session.id);
    return { ...saved, reply: `Listo, guardé la rutina en Mi rutina y cerré el entrenamiento. ${summary.totalSets} series en ${summary.durationMinutes} min.`, session, finished: true };
  }

  // Rutina dictada: "mañana piernas: sentadilla 4x8 con 80, prensa 4x12..."
  if (state.asking === "routine_group" && state.routineDraft) {
    const key = detectGroup(userText);
    if (!key) return { reply: "¿Es de piernas, pecho y hombros, espalda o cuerpo completo?", state, session };
    if (!state.routineDraft.items.length) return { reply: "Antes de armarla, ¿tenés alguna lesión o limitación física que deba tener en cuenta?", state: { pending: null, asking: "routine_limitations", routineDraft: { ...state.routineDraft, key } }, session };
    return storeRoutine(key, state.routineDraft.items, state.routineDraft.days, state.routineDraft.today, session);
  }
  if (state.asking === "routine_limitations" && state.routineDraft?.key) {
    if (clearlyNoLimitations(t)) {
      const tpl = state.routineDraft.key === "full" ? FULL_BODY : TEMPLATES[state.routineDraft.key];
      const next = await createRoutine(tpl.title, tpl.exercises);
      return { reply: `Listo, te armé ${tpl.title.toLowerCase()} para hoy. Tocá “Ver rutina” para revisarla.`, state: EMPTY_CHAT, session: next };
    }
    if (state.routineDraft.limitationDetails) return { reply: "Gracias por contármelo. Para adaptar la rutina con seguridad, seguí las indicaciones del profesional que te atiende y evitá entrenar con dolor activo. Cuando tengas claros los movimientos permitidos, te ayudo a armarla.", state: EMPTY_CHAT, session };
    return { reply: "¿Qué lesión o limitación tenés y qué movimientos te indicaron evitar? Si hay dolor activo, consultá con un profesional antes de entrenar.", state: { ...state, routineDraft: { ...state.routineDraft, limitationDetails: true } }, session };
  }
  if (state.asking === "session_finish_decision" && session) {
    if (/(otro|una mas|sigo|contin[uú]o|voy a hacer)/.test(t)) return { reply: "Dale, ¿qué ejercicio vas a hacer ahora?", state: EMPTY_CHAT, session };
    if (/(termin[eé]|listo|ya est[aá]|por hoy)/.test(t)) return { reply: "¿Querés que guarde los ejercicios de hoy como una rutina para repetirla?", state: { ...state, asking: "session_save_decision" }, session };
    return { reply: "¿Terminaste por hoy o vas a hacer otro ejercicio?", state, session };
  }
  if (state.asking === "session_save_decision" && session) {
    if (/^(no|mejor no|no gracias|prefiero que no)[.!\s]*$/.test(t)) {
      const summary = await finishSession(session.id);
      return { reply: `Listo, cerré el entrenamiento: ${summary.totalSets} series en ${summary.durationMinutes} min.`, state: EMPTY_CHAT, session, finished: true };
    }
    if (/\b(si|dale|guard|obvio)\b/.test(t) && state.routineDraft?.items.length) {
      const draft = state.routineDraft.items;
      const key = state.routineDraft.key ?? detectGroup("", draft);
      if (!key) return { reply: "¿La guardo para pecho, espalda, piernas o cuerpo completo?", state: { ...state, asking: "routine_group" }, session };
      const saved = await storeRoutine(key, draft, [], false, session);
      const summary = await finishSession(session.id);
      return { ...saved, reply: `Guardé ${saved.routine?.title ?? "la rutina"} en Mi rutina y cerré el entrenamiento. ${summary.totalSets} series en ${summary.durationMinutes} min.`, session, finished: true };
    }
    return { reply: "¿Querés guardar esta rutina para repetirla?", state, session };
  }
  if (session && /(voy a hacer|sumame|agregame|meteme|ahora hago|arranco con|empiezo con)/.test(t) && !/(hice|termine|complete|meti)/.test(t)) {
    const candidate = parseRoutine(userText)[0];
    if (candidate?.known) {
      const before = session.exercises.length;
      const updated = await addExerciseForFreeSession(candidate.name, session);
      const added = updated.exercises.length > before;
      return { reply: `${added ? "Sumé" : "Ya está en"} ${candidate.name} ${added ? "a esta sesión" : "la sesión"}. Todavía no anoté ninguna serie; contame cuando termines.`, state: EMPTY_CHAT, session: updated };
    }
  }
  // "agregame para los martes pecho, hombro y tríceps" / "sacame los jueves" / "los viernes piernas"
  {
    const days = detectDays(userText);
    const group = detectGroup(userText);
    const hasNumbers = /\d|\b(series?|por|x)\b/.test(wordsToDigits(userText));
    const remove = /(saca|quita|borra|elimina|libera|descanso|no entreno|no voy)/.test(t);
    if (days.length && !hasNumbers && (group || remove)) {
      const plan = Object.fromEntries(days.map((d) => [d, remove ? null : group])) as Partial<Record<DayKey, TemplateKey | null>>;
      await setPrefs({ plan });
      const r = group && !remove ? await getRoutine(group) : null;
      if (remove) return { reply: `Listo, ${daysLabel(days)} quedan de descanso.`, state: EMPTY_CHAT, session };
      const today = days.includes(argDay(0));
      if (r && r.custom) {
        const s2 = today ? await routineToToday(group!) : session;
        return { reply: `Listo, ${daysLabel(days)} te toca ${GROUP_NAMES[group!]}, con tu rutina:\n${r.items.map((i) => `• ${routineLine(i)}`).join("\n")}\nSi querés cambiar algo, decímelo.`, state: EMPTY_CHAT, session: s2, routine: r, routineToday: today };
      }
      return {
        reply: `Dale, ${daysLabel(days)} ${GROUP_NAMES[group!]}. ¿Qué ejercicios hacés? Decime cada uno con series y repeticiones, por ejemplo: "jalón 4x10 con 40, remo 3x12".\nSi no tenés una, decime "armala vos" y te dejo una.`,
        state: { pending: null, asking: "routine_exercises", routineDraft: { items: [], days, today, key: group! } }, session,
      };
    }
  }
  if (state.asking === "routine_exercises" && state.routineDraft?.key) {
    const d = state.routineDraft, key = d.key!;
    if (/(armala|armamela|arma vos|hacela vos|no se|no tengo|cualquiera|elegi vos|recomenda|la que quieras|predeterminad)/.test(t)) {
      const r = await getRoutine(key);
      const s2 = d.today ? await routineToToday(key) : session;
      return { reply: `Te dejo esta para ${GROUP_NAMES[key]}:\n${r.items.map((i) => `• ${routineLine(i)}`).join("\n")}\nLa vamos ajustando con lo que hagas. Si querés cambiar un ejercicio, decímelo.`, state: EMPTY_CHAT, session: s2, routine: r, routineToday: d.today };
    }
    const got = parseRoutine(userText);
    if (got.length) return storeRoutine(key, got, d.days, d.today, session);
  }
  const items = parseRoutine(userText);
  const saysDone = /(hice|termine|acabo|acabe|complete|meti|ya fueron)/.test(t);
  if (!saysDone && (items.length >= 2 || (items.length >= 1 && /(mi rutina|rutina de|rutina es|cargues|cargame|guardame|anotame la rutina)/.test(t)))) {
    const days = detectDays(userText);
    const today = days.includes(argDay(0)) || /(rutina para hoy|cargues|hoy hago|hoy toca)/.test(t);
    const key = detectGroup(userText, items);
    if (!key) {
      const list = items.map((i) => `• ${i.name} ${i.sets}×${i.reps}${i.weightKg ? ` · ${i.weightKg} kg` : ""}`).join("\n");
      return { reply: `Entendí esto:\n${list}\n¿Es tu rutina de piernas, pecho y hombros, espalda o cuerpo completo?`, state: { pending: null, asking: "routine_group", routineDraft: { items, days, today } }, session };
    }
    return storeRoutine(key, items, days, today, session);
  }

  if (!state.pending || !isAnswer || isNewTopic) {
    const general = await generalReply(t, session);
    if (general) return general;
  }
  if (!session) return { reply: "Todavía no tenés rutina para hoy. Decime qué querés entrenar (pecho, espalda, piernas o cuerpo completo) y te la armo.", state: EMPTY_CHAT, session };

  // Habla de lo que VA a hacer, no de algo hecho: orientarlo sin registrar nada.
  const isDone = /(hice|termine|acabo|complete|meti|saque|levante|\bfueron\b)/.test(t);
  if (!isDone && !(state.pending && isAnswer) && /(quier|quisiera|voy a|vamos a|me toca|tengo que|arranco con|empiezo con|como (se )?hago|como se hace)/.test(t)) {
    const m = matchExercise(userText, session);
    const ex = m && m.score >= 6 ? session.exercises.find((e) => e.id === m.id) : null;
    if (ex) {
      const w = brief.suggestions.find((x) => x.exerciseName === ex.exercise.name)?.suggestedWeightKg ?? ex.targetWeightKg;
      return { reply: `Dale. ${ex.exercise.name}: ${ex.targetSets} series de ${ex.targetReps} con ${kg(w)} kg. Contame cuando termines.`, state: EMPTY_CHAT, session };
    }
    if (!/(deshacer|terminar|cerrar|ocupad|peso|que toca|que entreno)/.test(t)) return { reply: "¿Qué querés hacer? Te puedo armar una rutina de pecho, espalda, piernas o cuerpo completo, cambiarte un ejercicio o anotar lo que hiciste.", state: EMPTY_CHAT, session };
  }

  // 1) Estoy esperando un dato del usuario
  if (state.pending && state.asking && !isNewTopic) {
    const entry: VoiceEntry = { ...state.pending, missing: [...state.pending.missing] };
    const planned = session.exercises.find((e) => e.id === entry.sessionExerciseId);
    const wantsPlanned = /(lo mismo|lo planeado|el de siempre|el que toca|el sugerido)/.test(t);
    const n = wordsToDigits(userText).match(/\d+(?:\.\d+)?/);
    if (state.asking === "exercise") {
      const m = matchExercise(userText, session);
      if (!m) return { reply: "No encontré ese ejercicio en tu rutina de hoy. Decime el nombre, por ejemplo \"press banca\".", state, session };
      entry.sessionExerciseId = m.id; entry.exerciseName = m.name; entry.missing = entry.missing.filter((x) => x !== "exercise");
    } else if (state.asking === "weight") {
      const d = wordsToDigits(userText);
      const nums = (d.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
      const mk = d.match(/(\d+(?:\.\d+)?)\s*(?:kilos?|kgs?)/), mr = d.match(/(\d+)\s*(?:repeticiones|repes|reps?)/);
      if (entry.missing.includes("reps") && (nums.length >= 2 || mr || wantsPlanned)) {
        const reps = wantsPlanned && planned ? planned.targetReps : mr ? +mr[1] : mk ? nums.find((x) => x !== +mk[1]) ?? nums[1] : nums[1];
        entry.reps = Math.round(reps); entry.missing = entry.missing.filter((x) => x !== "reps");
      }
      if (mr && !mk && nums.length === 1) return finishEntryAndAsk(entry, session);
      const w = wantsPlanned && planned ? planned.targetWeightKg : mk ? +mk[1] : mr ? nums.find((x) => x !== +mr[1]) ?? nums[0] : n ? +n[0] : null;
      if (w === null) return { reply: "Decime solo el número, en kilos. Ej: 40.", state, session };
      entry.weightKg = w; entry.missing = entry.missing.filter((x) => x !== "weight");
    } else {
      const r = wantsPlanned && planned ? planned.targetReps : n ? Math.round(+n[0]) : null;
      if (r === null) return { reply: "Decime solo el número de repeticiones. Ej: 8.", state, session };
      entry.reps = r; entry.missing = entry.missing.filter((x) => x !== "reps");
    }
    return finishEntryAndAsk(entry, session);
  }

  // 2) Preguntas y comandos
  if (/(deshacer|borra.*ultima|me equivoque|anula)/.test(t)) {
    const r = await undoLastSet(session);
    return { reply: r.text, state: EMPTY_CHAT, session: r.session };
  }
  if (/(que toca|que entreno|que hago hoy|que tengo hoy|rutina de hoy)/.test(t) && !/\d/.test(t)) {
    const list = session.exercises.map((e) => `${e.exercise.name} (${e.sets.length}/${e.targetSets})`).join(", ");
    return { reply: `Hoy: ${brief.title}. ${list}.`, state: EMPTY_CHAT, session };
  }
  if (/(cuanto (peso|subo|pongo)|que peso)/.test(t)) {
    const cur = session.exercises.find((e) => e.id === ctx.currentExerciseId) ?? session.exercises.find((e) => e.sets.length < e.targetSets);
    const sug = brief.suggestions.find((s) => s.exerciseName === cur?.exercise.name);
    return { reply: sug ? sug.text : `Para ${cur?.exercise.name ?? "ese ejercicio"} probá ${kg(cur?.targetWeightKg ?? 0)} kg.`, state: EMPTY_CHAT, session };
  }

  // Nombró un ejercicio del catálogo que no está en la rutina de hoy: se agrega, no se lo confunde con otro.
  if (/(hice|termine|series?|repeticiones|kilos?)/.test(t) && (matchExercise(userText, session)?.score ?? 0) < 6) {
    const { data: cat } = await supabase.from("exercises").select("*");
    const m = matchExercise(userText, { ...session, exercises: (cat ?? []).map((e) => ({ id: e.id, exercise: { name: e.name } })) } as unknown as Session);
    const ex = (cat ?? []).find((e) => e.id === m?.id);
    if (m && ex && m.score >= 6) {
      const { error } = await supabase.from("session_exercises").insert({ session_id: session.id, user_id: await ensureAuth(), exercise_id: ex.id,
        position: session.exercises.length + 1, target_sets: ex.default_sets, target_reps: ex.default_reps, target_weight_kg: ex.default_weight_kg, rest_seconds: ex.rest_seconds });
      if (error) throw new Error(error.message);
      return chatTurn(userText, EMPTY_CHAT, { ...ctx, session: await loadSession(session.id) });
    }
  }

  const intent = interpretVoice(userText, session, ctx.currentExerciseId);
  if (intent.type === "busy_machine") {
    const cur = session.exercises.find((e) => e.id === ctx.currentExerciseId) ?? session.exercises.find((e) => e.sets.length < e.targetSets);
    if (!cur) return { reply: "No hay ejercicio pendiente para cambiar.", state: EMPTY_CHAT, session };
    const r = await swapExercise(cur.id);
    return { reply: r.message, state: EMPTY_CHAT, session: r.session };
  }
  if (intent.type === "finish") {
    const s = await finishSession(session.id);
    const lines = s.exercises.map((e) => `• ${e.name}: ${e.sets} series, mejor ${kg(e.bestWeightKg)} kg → la próxima arrancá en ${kg(e.nextStartWeightKg)} kg`).join("\n");
    return { reply: `Entrenamiento cerrado. ${s.totalSets} series, ${s.totalVolumeKg} kg movidos en ${s.durationMinutes} min.\n${lines}\n${s.message}`, state: EMPTY_CHAT, session, finished: true };
  }
  // Sin señal de que hizo algo (verbo, número o ejercicio nombrado) no se asume una serie.
  const evidence = isDone || /\d/.test(wordsToDigits(userText)) || /(series?|repes|repeticiones|kilos?)/.test(t) || (matchExercise(userText, session)?.score ?? 0) >= 6;
  if (intent.type === "log" && evidence) return finishEntryAndAsk(intent.entry, session);
  return { reply: "No te entendí. Contame qué hiciste, por ejemplo: \"hice 3 series de press banca con 40 kilos\".", state: EMPTY_CHAT, session };
}

async function finishEntry(entry: VoiceEntry, session: Session): Promise<ChatResult> {
  const q = nextQuestion(entry);
  if (q) return { reply: q.text, state: { pending: entry, asking: q.asking }, session };
  const r = await logVoiceEntry(entry);
  const plural = entry.sets > 1 ? `${entry.sets} series` : "1 serie";
  return { reply: `Anotado: ${plural} de ${entry.exerciseName}, ${entry.reps} × ${kg(entry.weightKg!)} kg. ${r.message}`, state: EMPTY_CHAT, session: r.session };
}

const FULL_BODY = { title: "Cuerpo completo", exercises: ["Prensa", "Press de pecho en máquina", "Jalón al pecho", "Press de hombros en máquina", "Curl femoral"] };

/** Respaldo sin LLM: rutinas y preguntas típicas. null = no es un pedido general. */
async function generalReply(t: string, session: Session | null): Promise<ChatResult | null> {
  const say = (reply: string, s = session): ChatResult => ({ reply, state: EMPTY_CHAT, session: s });
  if (/^(gracias|genial|dale|ok|joya|buenisimo|perfecto)\b/.test(t) && t.length < 25) return say("¡Vamos! Contame cuando hagas el próximo ejercicio.");
  if (/(dolor|me duele|lesion|mareo|mareado)/.test(t)) return say("Pará ahí. No fuerces ese movimiento; si el dolor es fuerte o sigue, consultá a un profesional. Si querés, armamos otra cosa para hoy.");
  if (/(cuantos dias|cuantas veces)/.test(t)) return say("Si recién arrancás, 3 días por semana rinden muchísimo: un día entrenás, otro descansás. Cuando te sientas cómodo, pasamos a 4.");
  if (/^(hola|buenas|buen dia|que tal|que onda)\b/.test(t) && t.length < 25) return say("¡Buenas! ¿Qué entrenamos hoy? Te armo una rutina o registramos lo que ya hiciste.");
  const isLog = /(hice|termine|\d+\s*(series|x|por|kilos|kg|rep))/.test(t);
  const wants = /(rutina|arma|crea|quiero entrenar|entrenar|empezar|principiante|toca hacer|hagamos|hoy quiero)/.test(t);
  // "quiero hacer piernas hoy", "mejor espalda", "cambiame a pecho": pide rutina, no cuenta una serie
  const asksMuscle = /(pecho|hombros?|triceps|espalda|biceps|piernas?|gluteos?|cuadriceps|cuerpo completo|full body)/.test(t)
    && /(quier|quisiera|hacer|hoy|vamos|prefier|mejor|cambi|dame|toca|prepar|tengo ganas)/.test(t) && !/(curl|press|polea|maquina|elevaci|extension)/.test(t);
  const bare = /^(pecho|hombros?|triceps|espalda|biceps|piernas?|cuerpo completo|full body|todo)[.! ]*$/.test(t);
  if (!isLog && !/que toca|rutina de hoy/.test(t) && (wants || bare || asksMuscle)) {
    const tpl = /(piern|gluteo|cuadriceps)/.test(t) ? TEMPLATES.legs : /(espalda|biceps)/.test(t) ? TEMPLATES.pull : /(pecho|hombro|triceps)/.test(t) ? TEMPLATES.push
      : /(cuerpo completo|full|todo|principiante|empezar|primera|simple)/.test(t) ? FULL_BODY : null;
    if (!tpl) return { reply: "Dale. ¿Qué querés trabajar: pecho, espalda, piernas o cuerpo completo?", state: { pending: null, asking: "routine_group", routineDraft: { items: [], days: [], today: true } }, session };
    const key: TemplateKey = tpl === TEMPLATES.push ? "push" : tpl === TEMPLATES.pull ? "pull" : tpl === TEMPLATES.legs ? "legs" : "full";
    return { reply: "Antes de armarla, ¿tenés alguna lesión o limitación física que deba tener en cuenta?", state: { pending: null, asking: "routine_limitations", routineDraft: { items: [], days: [], today: true, key } }, session };
  }
  return null;
}

/**
 * Entrada principal del chat. Usa el coach con LLM (Edge Function `coach`); si no está disponible, responde con reglas.
 * `messages` incluye el último mensaje del usuario.
 */
export async function sendToCoach(messages: ChatMessage[], state: ChatState, ctx: ChatContext): Promise<ChatResult> {
  await ensureAuth();
  const lastText = messages[messages.length - 1]?.text ?? "";
  const groupStart = await startSavedGroupRoutine(lastText);
  if (groupStart) return groupStart;
  const { data, error } = await supabase.functions.invoke("coach", { body: { messages } });
  if (!error && data?.reply) {
    const session = data.finished ? null : data.changed ? await findTodaySession() : ctx.session;
    return { reply: data.reply, state: EMPTY_CHAT, session, finished: data.finished };
  }
  // Si el LLM llegó a guardar algo antes de fallar, no repetimos la acción con las reglas.
  const detail = await (error as { context?: Response } | null)?.context?.json?.().catch(() => null);
  if (detail?.changed) return { reply: "Guardé el cambio, pero se me cortó la respuesta. ¿Seguimos?", state: EMPTY_CHAT, session: await findTodaySession() };
  return chatTurn(messages[messages.length - 1].text, state, ctx);
}
