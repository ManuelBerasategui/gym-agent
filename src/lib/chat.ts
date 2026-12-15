import { supabase } from "@/lib/supabase";
import { ensureAuth, loadSession, swapExercise, finishSession, addExerciseToSession } from "@/lib/gym";
import { findTodaySession } from "@/lib/plan";
import { argDay, daysLabel, detectDays, detectGroup, getRoutine, parseRoutine, routineLine, routineToToday, saveRoutine } from "@/lib/routines";
import { getPrefs, setPrefs } from "@/lib/plan";
import { interpretVoice } from "@/lib/agent";
import { logVoiceEntry, matchExercise, parseVoice, wordsToDigits } from "@/lib/voice";
import type { AgentBoot, ChatMessage, ChatState, DailyBrief, DayKey, ParsedRoutineItem, Routine, Session, TemplateKey, VoiceEntry } from "@/types/gym";
import { EMPTY_CHAT } from "@/types/gym";

const kg = (n: number) => String(n).replace(".", ",");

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
  if (e.missing.includes("reps")) return { asking: "reps", text: `¿Cuántas repeticiones hiciste en ${e.exerciseName}?` };
  if (e.missing.includes("weight")) return { asking: "weight", text: `¿Cuánto peso usaste en ${e.exerciseName}? (en kg)` };
  return null;
}

function unclearAnswer(state: ChatState, field: "exercise" | "weight" | "reps", session: Session | null): ChatResult {
  const attempt = state.pendingRetries ?? 0;
  const name = field === "weight" ? "el peso" : field === "reps" ? "las repeticiones" : "el ejercicio";
  const replies = [
    `No pude interpretar ${name} en ese mensaje. Necesito ese dato para registrarlo. Podés escribirlo de nuevo, por ejemplo ${field === "weight" ? "“40 kg”" : field === "reps" ? "“8 repeticiones”" : "“press banca”"}, o cargarlo manualmente en el campo que aparece abajo.`,
    `Sigo sin poder reconocer ${name}. Para que no demos vueltas, escribilo en números (${field === "weight" ? "40 kg" : field === "reps" ? "8 repeticiones" : "el nombre del ejercicio"}) o usá el ingreso manual.`,
    `No quedó claro ${name}. Podés ingresarlo manualmente abajo y seguimos desde ahí.`,
  ];
  return { reply: replies[Math.min(attempt, replies.length - 1)], state: { ...state, pendingRetries: attempt + 1 }, session };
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
  offerCardio?: string;
  cardioDistanceActivity?: string;
  /** Rutina que se acaba de guardar (para mostrar "Rutina lista"). routineToday: quedó cargada como el entrenamiento de hoy. */
  routine?: Routine; routineToday?: boolean;
};

const GROUP_NAMES: Record<TemplateKey, string> = { push: "pecho, hombro y tríceps", pull: "espalda y bíceps", legs: "piernas", full: "cuerpo completo" };

type GuidedRoutineDraft = NonNullable<ChatState["routineDraft"]> & { workflow?: "today_capture" | "confirm_routine_save" };
const isGuidedDraft = (state: ChatState): state is ChatState & { routineDraft: GuidedRoutineDraft } =>
  ["today_capture", "confirm_routine_save"].includes((state.routineDraft as GuidedRoutineDraft | null | undefined)?.workflow ?? "");

function isGroupOnly(text: string, group: TemplateKey | null): boolean {
  if (!group) return false;
  const remainder = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(hoy|ahora|voy|vamos|a|hacer|hago|hacemos|arranco|arrancar|empiezo|empezar|con|toca|quiero|me toca|entreno|entrenar|salgo|salir|meto|pecho|pectorales|hombro|hombros|triceps|espalda|dorsal|biceps|pierna|piernas|gluteos|cuadriceps|tren inferior|cuerpo completo|full body|y|tambien|ademas|de|el|la|los|las|un|una|grupo|muscular)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ").trim();
  return remainder.length < 5;
}

function groupPrompt(text: string, key: TemplateKey): string {
  const t = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (key === "push" && /pecho/.test(t) && /hombro|triceps/.test(t)) return "pecho, hombros y tríceps";
  if (key === "push" && /hombro/.test(t) && !/pecho/.test(t)) return "hombros";
  if (key === "push" && /triceps/.test(t) && !/pecho|hombro/.test(t)) return "tríceps";
  if (key === "pull" && /espalda/.test(t) && /biceps/.test(t)) return "espalda y bíceps";
  if (key === "pull" && /biceps/.test(t) && !/espalda/.test(t)) return "bíceps";
  return key === "push" ? "pecho" : key === "pull" ? "espalda" : key === "legs" ? "piernas" : "cuerpo completo";
}

function explicitExerciseItems(text: string): ParsedRoutineItem[] {
  const normalized = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return parseRoutine(text).filter((item) => item.name !== "Tríceps en polea" || /triceps.{0,14}(polea|cable)|(?:polea|cable).{0,14}triceps/.test(normalized));
}

function groupForExercise(item: ParsedRoutineItem): TemplateKey {
  const detected = detectGroup("", [item]);
  if (detected) return detected;
  const name = item.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/(press|flexion|lagartija|fondo|triceps|hombro|apertura)/.test(name)) return "push";
  if (/(dominada|remo|curl|jalon|espalda|biceps)/.test(name)) return "pull";
  if (/(sentadilla|prensa|peso muerto|gemelo|estocada|pierna|gluteo)/.test(name)) return "legs";
  return "full";
}

function captureState(draft: GuidedRoutineDraft, asking: "routine_group" | "routine_exercises"): ChatState {
  return { pending: null, asking, routineDraft: draft };
}

async function continueGuidedRoutine(text: string, state: ChatState, session: Session | null): Promise<ChatResult> {
  const draft = state.routineDraft as GuidedRoutineDraft;
  const normalized = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const group = detectGroup(text);
  const items = explicitExerciseItems(text);
  const cardio = /\b(bici|bicicleta|correr|trote|running|cardio)\b/.test(normalized);
  const closingText = normalized.replace(/[.!?,]/g, " ").replace(/\s+/g, " ").trim();
  const saysDone = /^(?:(?:no|dale|bueno|listo)[\s]+)*(?:nada mas(?: por hoy)?|no hago (?:nada )?mas|no voy a hacer mas|eso es todo|termine|terminamos|listo por hoy|ya esta|hasta ahi|con eso estoy)$/.test(closingText);

  if (cardio) {
    const prefs = await getPrefs();
    const name = /\b(bici|bicicleta)\b/.test(normalized) ? "Bicicleta fija" : "Correr";
    if (!prefs.profile.trainingModes?.includes("cardio")) return { reply: "Veo que querés hacer cardio. ¿Querés sumarlo a tu perfil para incluirlo en tus entrenamientos?", state, session, offerCardio: name };
    return { reply: `Dale, sumamos ${name.toLowerCase()}. ¿Cuántos kilómetros pensás hacer?`, state, session, cardioDistanceActivity: name };
  }

  if (draft.workflow === "confirm_routine_save") {
    if (/^(si|sí|dale|de una|guardala|guardemos|quiero|obvio|ok)([.!?, ]|$)/.test(normalized)) {
      if (!draft.items.length || !draft.key) return { reply: "No encontré ejercicios para guardar. Decime qué vas a hacer hoy y los armamos.", state: captureState({ ...draft, workflow: "today_capture", key: undefined }, "routine_group"), session };
      const title = draft.key === "full" ? "Rutina de hoy" : GROUP_NAMES[draft.key];
      const saved = await saveRoutine(draft.key, draft.items, [argDay(0)], title);
      return { reply: `Listo, guardé ${saved.items.length} ejercicios como rutina de hoy y los asigné a este día.`, state: EMPTY_CHAT, session, routine: saved, routineToday: true };
    }
    if (/^(no|ahora no|no por ahora|no quiero)([.!?, ]|$)/.test(normalized)) return { reply: "Dale, queda armado para hoy. No lo guardé como rutina recurrente.", state: EMPTY_CHAT, session };
    return { reply: "¿Querés que lo guarde como una rutina recurrente para este día?", state, session };
  }

  if (state.asking === "routine_group") {
    const inferredGroup = group ?? (items[0] ? groupForExercise(items[0]) : null);
    if (!inferredGroup) return { reply: "Dale. ¿Qué vas a hacer hoy?", state, session };
    const nextDraft = { ...draft, key: inferredGroup } as GuidedRoutineDraft;
    if (group && isGroupOnly(text, group)) return { reply: `Buenísimo, hoy vas a hacer ${groupPrompt(text, group)}. ¿Qué ejercicios vas a hacer?`, state: captureState(nextDraft, "routine_exercises"), session };
    return continueGuidedRoutine(text, captureState(nextDraft, "routine_exercises"), session);
  }

  if (state.asking === "routine_exercises") {
    if (group && isGroupOnly(text, group) && !saysDone) {
      const nextKey = draft.key && draft.key !== group ? "full" : draft.key ?? group;
      const nextDraft = { ...draft, key: nextKey } as GuidedRoutineDraft;
      return { reply: `Dale, sumamos ${groupPrompt(text, group)}. ¿Qué ejercicios vas a hacer?`, state: captureState(nextDraft, "routine_exercises"), session };
    }
    if (saysDone) {
      if (!draft.items.length) return { reply: "Todavía no anoté ejercicios. ¿Qué vas a hacer hoy?", state: captureState({ ...draft, key: undefined }, "routine_group"), session };
      return { reply: "Dale, por hoy anoté lo que vas a hacer. ¿Querés que lo guarde como una rutina recurrente para este día?", state: { ...state, routineDraft: { ...draft, workflow: "confirm_routine_save" } as ChatState["routineDraft"] }, session };
    }
    if (items.length) {
      let updatedSession = session;
      const combined = [...draft.items];
      let key = draft.key;
      const addedNames: string[] = [];
      for (const item of items) {
        if (!item.known) continue;
        const itemGroup = groupForExercise(item);
        if (itemGroup) key = key && key !== itemGroup ? "full" : key ?? itemGroup;
        const result = await addExerciseToSession(updatedSession?.id ?? null, item.name, item.sets, item.reps, item.weightKg ?? undefined);
        updatedSession = result.session;
        addedNames.push(result.name);
        const existingIndex = combined.findIndex((saved) => saved.name.toLowerCase() === result.name.toLowerCase());
        if (existingIndex >= 0) combined[existingIndex] = { ...item, name: result.name };
        else combined.push({ ...item, name: result.name });
      }
      if (!addedNames.length) return { reply: "No reconocí ese ejercicio. Decime el nombre como lo conocés y lo buscamos.", state, session };
      const nextDraft = { ...draft, items: combined, key } as GuidedRoutineDraft;
      return { reply: `Anoté ${addedNames.join(", ")} en la rutina de hoy; todavía no registré ninguna serie. ¿Vas a sumar otro ejercicio o grupo muscular, o terminaste por hoy?`, state: captureState(nextDraft, "routine_exercises"), session: updatedSession };
    }
    if (/\b(si|dale|otro|otra|tambien|ademas|uno mas|una mas)\b/.test(normalized)) return { reply: "Dale, ¿qué ejercicio o grupo muscular vas a sumar?", state, session };
  }

  return { reply: "¿Qué vas a hacer hoy? Podés decirme un grupo muscular, un ejercicio de gimnasio, una actividad de cardio o uno de calistenia.", state: captureState(draft, "routine_group"), session };
}

async function startGroupRoutine(text: string, currentSession: Session | null, state: ChatState): Promise<ChatResult | null> {
  const normalized = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (isGuidedDraft(state)) return continueGuidedRoutine(text, state, currentSession);
  if (!state.asking && /(ya tengo una rutina|tengo una rutina|tengo rutina|quiero cargar mi rutina|quiero contarte mi rutina)/.test(normalized)) {
    const draft = { items: [], days: [argDay(0)], today: true, workflow: "today_capture" } as GuidedRoutineDraft;
    return { reply: "Dale. ¿Qué vas a hacer hoy?", state: captureState(draft, "routine_group"), session: currentSession };
  }
  if (["routine_limitations", "routine_limitation_details", "session_choice"].includes(state.asking ?? "")) return null;
  if (/(\barm(a|ame|emos)\b.*\brutina\b|\bcre(a|ame)\b.*\brutina\b|\bprepar(a|ame)\b.*\brutina\b)/.test(normalized)) return null;
  if (/(\bhice\b|\bmeti\b|\bcomplete\b|\btermine\b|\bacabe\b)/.test(normalized)) return null;
  const hasStartIntent = /(\barranco\b|\barrancar\b|\barranque\b|\bempiezo\b|\bempezar\b|\bvoy con\b|\bmeto\b|\bhago\b|\btoca\b|\bahora\b|\bhoy\b|\bquiero\b|\bya\b|\bdale\b|\bdame\b)/.test(normalized);
  const key = detectGroup(text);
  const cardio = /\b(bici|bicicleta|correr|trote|running|cardio)\b/.test(normalized);
  if (cardio) {
    const prefs = await getPrefs();
    const name = /\b(bici|bicicleta)\b/.test(normalized) ? "Bicicleta fija" : "Correr";
    if (!prefs.profile.trainingModes?.includes("cardio")) return { reply: "Veo que querés hacer cardio. ¿Querés sumarlo a tu perfil para incluirlo en tus entrenamientos?", state: EMPTY_CHAT, session: currentSession, offerCardio: name };
    return { reply: `Dale, sumamos ${name.toLowerCase()}. ¿Cuántos kilómetros pensás hacer?`, state: EMPTY_CHAT, session: currentSession, cardioDistanceActivity: name };
  }
  const groupOnly = isGroupOnly(text, key);
  const items = explicitExerciseItems(text);
  const saysPlan = hasStartIntent && items.length > 0;
  if (!groupOnly && !saysPlan) return null;
  const draft = { items: [], days: [argDay(0)], today: true, key: key ?? undefined, workflow: "today_capture" } as GuidedRoutineDraft;
  if (groupOnly && key) return { reply: `Dale, hoy vas a hacer ${groupPrompt(text, key)}. ¿Qué ejercicios vas a hacer?`, state: captureState(draft, "routine_exercises"), session: currentSession };
  return continueGuidedRoutine(text, captureState(draft, "routine_exercises"), currentSession);
}

function askRoutineLimitations(key: TemplateKey, days: DayKey[], today: boolean, session: Session | null): ChatResult {
  return { reply: "Antes de armarla, ¿tenés alguna lesión o limitación física que deba tener en cuenta?", state: { pending: null, asking: "routine_limitations", routineDraft: { items: [], days, today, key } }, session };
}

async function buildSuggestedRoutine(key: TemplateKey, days: DayKey[], today: boolean, session: Session | null): Promise<ChatResult> {
  const prefs = await getPrefs();
  const base = await getRoutine(key);
  const strengthGoal = prefs.profile.goal === "strength";
  const enduranceGoal = prefs.profile.goal === "endurance";
  const weeklyDays = prefs.profile.daysPerWeek ?? 3;
  const volumeSets = weeklyDays <= 2 ? 4 : weeklyDays >= 5 ? 2 : 3;
  const plannedItems = base.items.map((item) => {
    const compound = /(sentadilla|prensa|press|peso muerto|remo|jal[oó]n)/i.test(item.name);
    const targetSets = strengthGoal && compound ? Math.min(4, volumeSets + 1) : volumeSets;
    const targetReps = strengthGoal ? (compound ? 6 : 10) : enduranceGoal ? (compound ? 12 : 15) : (compound ? 10 : 12);
    return { name: item.name, sets: targetSets, reps: targetReps, weightKg: item.weightKg, known: true };
  });
  await saveRoutine(key, plannedItems, days, base.title);
  const nextSession = today ? await routineToToday(key) : session;
  const goalLabel = strengthGoal ? "fuerza" : enduranceGoal ? "resistencia" : "ganar músculo";
  const frequency = prefs.profile.daysPerWeek ? ` para entrenar ${prefs.profile.daysPerWeek} días por semana` : "";
  return { reply: `Listo. Te armé y guardé la rutina de ${GROUP_NAMES[key]} para ${goalLabel}${frequency}. Tocá “Ver rutina” para revisar los ejercicios y sus objetivos antes de empezar.`, state: EMPTY_CHAT, session: nextSession };
}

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

/**
 * Un turno de chat. El agente registra, y si falta un dato (peso, reps, ejercicio) lo PREGUNTA.
 * Guardá `state` y pasalo en el siguiente turno; actualizá la UI con `session`.
 */
export async function chatTurn(userText: string, state: ChatState, ctx: ChatContext): Promise<ChatResult> {
  const { session, brief } = ctx;
  const t = userText.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const startGroup = await startGroupRoutine(userText, session, state);
  if (startGroup) return startGroup;
  if (state.asking === "session_choice" && state.routineDraft?.key) {
    const key = state.routineDraft.key;
    if (/(arm(a|ala|ame|emos)|rutina|prepar(a|ame)|no se|no sé|recomenda|elegi vos)/.test(t)) {
      return askRoutineLimitations(key, [argDay(0)], true, session);
    }
    const items = parseRoutine(userText);
    if (items.length) {
      const item = items[0];
      const added = await addExerciseToSession(session?.id ?? null, item.name, item.sets, item.reps, item.weightKg ?? undefined);
      const didIt = /(hice|termine|complete|meti|ya hice|acabo de)/.test(t);
      if (didIt) {
        const entry = parseVoice(userText, added.session);
        const question = nextQuestion(entry);
        if (question) return { reply: question.text, state: { pending: entry, asking: question.asking, pendingRetries: 0 }, session: added.session };
        return finishEntry(entry, added.session);
      }
      return { reply: `Dale, sumé ${added.name} a la sesión de hoy. Cuando termines una serie, contame qué hiciste y lo anoto.`, state: EMPTY_CHAT, session: added.session };
    }
    if (/(ya se|ya sé|si|sí|dale|tengo pensado|tengo uno)/.test(t)) {
      return { reply: "Dale, ¿con qué ejercicio arrancás? Podés decirlo como te salga; si falta algún dato te ayudo a completarlo.", state, session };
    }
    return { reply: `Podés decirme el ejercicio con el que empezás o pedirme que te arme la rutina de ${GROUP_NAMES[key]}.`, state, session };
  }
  const plannedItems = parseRoutine(userText);
  const saysPlanExercise = !/\bmanana\b/.test(t) && !/(hice|termine|complete|ya fueron|meti)/.test(t)
    && /(quiero hacer|voy a|vamos a|sumame|meteme|agregame|agrega|inclui|arranco con|empiezo con)/.test(t);
  if (saysPlanExercise && plannedItems.length) {
    const item = plannedItems[0];
    const updated = await addExerciseToSession(session?.id ?? null, item.name, item.sets, item.reps, item.weightKg ?? undefined);
    const verb = updated.added ? "Sumé" : "Actualicé";
    return { reply: `${verb} ${updated.name} en la rutina de hoy: ${item.sets} series de ${item.reps}${item.weightKg !== null ? ` con ${kg(item.weightKg)} kg` : ""}. Todavía no anoté ninguna serie.`, state: EMPTY_CHAT, session: updated.session };
  }
  const isAnswer = /\d/.test(wordsToDigits(userText)) || /(lo mismo|lo planeado|el de siempre|el que toca|el sugerido)/.test(t) || state.asking === "exercise";
  const wantsFinish = /(termine|terminamos|listo por hoy|cerrar|fin del entreno|ya esta)/.test(t) && !/\d|series?/.test(wordsToDigits(userText));
  const isNewTopic = wantsFinish || /(rutina|deshacer|ocupad|que toca|cuantos dias)/.test(t);
  // Sin ejercicio nombrado, se sigue con el último que anotó ("otra de 7 con 80").
  if (session) {
    const last = session.exercises.flatMap((e) => e.sets.map((s) => ({ e, at: s.createdAt }))).sort((a, b) => b.at.localeCompare(a.at))[0];
    if (last && last.e.sets.length < last.e.targetSets) ctx = { ...ctx, currentExerciseId: last.e.id };
  }

  // Rutina dictada: "mañana piernas: sentadilla 4x8 con 80, prensa 4x12..."
  if (state.asking === "routine_group" && state.routineDraft) {
    const key = detectGroup(userText);
    if (!key) return { reply: "¿Es de piernas, pecho y hombros, espalda o cuerpo completo?", state, session };
    if (!state.routineDraft.items.length) return askRoutineLimitations(key, state.routineDraft.days, state.routineDraft.today, session);
    return storeRoutine(key, state.routineDraft.items, state.routineDraft.days, state.routineDraft.today, session);
  }
  if (state.asking === "routine_limitations" && state.routineDraft?.key) {
    if (/\b(no|ninguna|ninguno|nada|no tengo|sin lesiones|sin limitaciones)\b/.test(t)) return buildSuggestedRoutine(state.routineDraft.key, state.routineDraft.days, state.routineDraft.today, session);
    return { reply: "¿Qué lesión o limitación tenés, y qué movimientos te indicaron evitar? Si hay dolor activo, seguí la indicación de un profesional antes de entrenar.", state: { ...state, asking: "routine_limitation_details" }, session };
  }
  if (state.asking === "routine_limitation_details" && state.routineDraft?.key) {
    return { reply: "Gracias, lo tengo en cuenta. No voy a adivinar qué movimientos son seguros: si tenés una lista de ejercicios permitidos, pasámela y la organizo; si no, consultalo con un profesional antes de armar la rutina.", state: EMPTY_CHAT, session };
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
      if (!m) return unclearAnswer(state, "exercise", session);
      entry.sessionExerciseId = m.id; entry.exerciseName = m.name; entry.missing = entry.missing.filter((x) => x !== "exercise");
    } else if (state.asking === "weight") {
      const d = wordsToDigits(userText);
      const nums = (d.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
      const mk = d.match(/(\d+(?:\.\d+)?)\s*(?:kilos?|kgs?)/), mr = d.match(/(\d+)\s*(?:repeticiones|repes|reps?)/);
      if (entry.missing.includes("reps")) {
        if (mr) { entry.reps = Math.round(+mr[1]); entry.missing = entry.missing.filter((x) => x !== "reps"); }
        else if (wantsPlanned && planned) { entry.reps = planned.targetReps; entry.missing = entry.missing.filter((x) => x !== "reps"); }
        else if (nums.length >= 2 && !mk) { entry.reps = Math.round(nums[0]); entry.missing = entry.missing.filter((x) => x !== "reps"); }
      }
      if (mr && !mk && nums.length === 1) return finishEntry(entry, session);
      const w = wantsPlanned && planned ? planned.targetWeightKg : mk ? +mk[1] : mr ? nums.find((x) => x !== +mr[1]) ?? nums[0] : n ? +n[0] : null;
      if (entry.missing.includes("reps") && w !== null) return unclearAnswer({ ...state, asking: "reps" }, "reps", session);
      if (w === null) return unclearAnswer(state, "weight", session);
      entry.weightKg = w; entry.missing = entry.missing.filter((x) => x !== "weight");
    } else {
      if (/\b(?:kg|kilos?|kilogramos?)\b/.test(t)) return unclearAnswer(state, "reps", session);
      const r = wantsPlanned && planned ? planned.targetReps : n ? Math.round(+n[0]) : null;
      if (r === null) return unclearAnswer(state, "reps", session);
      entry.reps = r; entry.missing = entry.missing.filter((x) => x !== "reps");
    }
    return finishEntry(entry, session);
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

  // "otra igual", "una más igual", "lo mismo": repite la última serie que anotó
  if (/(otra (igual|mas|serie|asi)|una mas|lo mismo|igual que (antes|la anterior)|repeti)/.test(t) && !/\d/.test(wordsToDigits(userText))) {
    const last = session.exercises.flatMap((e) => e.sets.map((x) => ({ e, x }))).sort((a, b) => b.x.createdAt.localeCompare(a.x.createdAt))[0];
    if (last) return finishEntry({ transcript: userText, exerciseName: last.e.exercise.name, sessionExerciseId: last.e.id, sets: 1, reps: last.x.reps, weightKg: last.x.weightKg, missing: [], assumed: [] }, session);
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
  if (intent.type === "log" && evidence) return finishEntry(intent.entry, session);
  return { reply: "No te entendí. Contame qué hiciste, por ejemplo: \"hice 3 series de press banca con 40 kilos\".", state: EMPTY_CHAT, session };
}

async function finishEntry(entry: VoiceEntry, session: Session): Promise<ChatResult> {
  if (entry.reps !== null && (!Number.isFinite(entry.reps) || entry.reps < 1)) {
    entry.reps = null;
    if (!entry.missing.includes("reps")) entry.missing.push("reps");
  }
  if (entry.weightKg !== null && (!Number.isFinite(entry.weightKg) || entry.weightKg < 0)) {
    entry.weightKg = null;
    if (!entry.missing.includes("weight")) entry.missing.push("weight");
  }
  const q = nextQuestion(entry);
  if (q) return { reply: q.text, state: { pending: entry, asking: q.asking, pendingRetries: 0 }, session };
  const r = await logVoiceEntry(entry);
  const plural = entry.sets > 1 ? `${entry.sets} series` : "1 serie";
  return { reply: `Anotado: ${plural} de ${entry.exerciseName}, ${entry.reps} × ${kg(entry.weightKg!)} kg. ${r.message}`, state: EMPTY_CHAT, session: r.session };
}


/** Respaldo sin LLM: rutinas y preguntas típicas. null = no es un pedido general. */
async function generalReply(t: string, session: Session | null): Promise<ChatResult | null> {
  const say = (reply: string, s = session): ChatResult => ({ reply, state: EMPTY_CHAT, session: s });
  if (/(despues|mas tarde|luego).*(volvemos|volver|retomar|retomamos|regresar)|(?:volvemos|volver|retomar|retomamos|regresar).*(despues|mas tarde|luego)/.test(t)) {
    return say("Sí, cuando quieras retomarlo decime “volvamos a ese ejercicio” y lo agrego de nuevo al entrenamiento de hoy. Mientras tanto seguimos con el ejercicio alternativo.");
  }
  if (/^(gracias|genial|dale|ok|joya|buenisimo|perfecto)\b/.test(t) && t.length < 25) return say("¡Vamos! Contame cuando hagas el próximo ejercicio.");
  if (/(dolor|me duele|lesion|mareo|mareado)/.test(t)) return say("Pará ahí. No fuerces ese movimiento; si el dolor es fuerte o sigue, consultá a un profesional. Si querés, armamos otra cosa para hoy.");
  if (/(cuantos dias|cuantas veces)/.test(t)) return say("Si recién arrancás, 3 días por semana rinden muchísimo: un día entrenás, otro descansás. Cuando te sientas cómodo, pasamos a 4.");
  if (/^(hola|buenas|buen dia|que tal|que onda)\b/.test(t) && t.length < 25) return say("¡Buenas! ¿Qué entrenamos hoy? Te armo una rutina o registramos lo que ya hiciste.");
  // Los datos del perfil (p. ej. "78 kg", "4 días") no son una serie hecha.
  // Un pedido explícito de armar/guardar rutina también debe ganar aunque incluya esos números.
  const explicitRoutineAsk = /(armame|arme|preparame|prepara una rutina|creame una rutina|quiero que me armes|guardala|cargala para hoy|rutina para hoy)/.test(t);
  const isLog = !explicitRoutineAsk && /(hice|termine|complete|meti|\d+\s*(series|x|por|kilos|kg|rep))/.test(t);
  const wants = /(rutina|arma|crea|quiero entrenar|entrenar|empezar|principiante|toca hacer|hagamos|hoy quiero)/.test(t);
  // "quiero hacer piernas hoy", "mejor espalda", "cambiame a pecho": pide rutina, no cuenta una serie
  const asksMuscle = /(pecho|hombros?|triceps|espalda|biceps|piernas?|gluteos?|cuadriceps|cuerpo completo|full body)/.test(t)
    && /(quier|quisiera|hacer|hoy|vamos|prefier|mejor|cambi|dame|toca|prepar|tengo ganas)/.test(t) && !/(curl|press|polea|maquina|elevaci|extension)/.test(t);
  const bare = /^(pecho|hombros?|triceps|espalda|biceps|piernas?|cuerpo completo|full body|todo)[.! ]*$/.test(t);
  if (!isLog && !/que toca|rutina de hoy/.test(t) && (wants || bare || asksMuscle)) {
    const key: TemplateKey | null = /(piern|gluteo|cuadriceps)/.test(t) ? "legs" : /(espalda|biceps)/.test(t) ? "pull" : /(pecho|hombro|triceps)/.test(t) ? "push"
      : /(cuerpo completo|full|todo|principiante|empezar|primera|simple)/.test(t) ? "full" : null;
    if (!key) return say("Dale. ¿Qué querés trabajar: pecho, espalda, piernas o cuerpo completo?");
    const prefs = await getPrefs();
    const base = await getRoutine(key);
    const strengthGoal = prefs.profile.goal === "strength";
    const enduranceGoal = prefs.profile.goal === "endurance";
    const weeklyDays = prefs.profile.daysPerWeek ?? 3;
    const volumeSets = weeklyDays <= 2 ? 4 : weeklyDays >= 5 ? 2 : 3;
    const plannedItems = base.items.map((item) => {
      const compound = /(sentadilla|prensa|press|peso muerto|remo|jal[oó]n)/i.test(item.name);
      const targetSets = strengthGoal && compound ? Math.min(4, volumeSets + 1) : volumeSets;
      const targetReps = strengthGoal ? (compound ? 6 : 10) : enduranceGoal ? (compound ? 12 : 15) : (compound ? 10 : 12);
      return { name: item.name, sets: targetSets, reps: targetReps, weightKg: item.weightKg, known: true };
    });
    await saveRoutine(key, plannedItems, base.days, base.title);
    const s = await routineToToday(key);
    const goalLabel = strengthGoal ? "fuerza" : enduranceGoal ? "resistencia" : "ganar músculo";
    const frequency = prefs.profile.daysPerWeek ? ` para entrenar ${prefs.profile.daysPerWeek} días por semana` : "";
    return say(`Listo. Te armé y guardé la rutina de ${GROUP_NAMES[key]} para ${goalLabel}${frequency}. Tocá “Ver rutina” para revisar los ejercicios y sus objetivos antes de empezar.`, s);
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
  const startGroup = await startGroupRoutine(lastText, ctx.session, state);
  if (startGroup) return startGroup;
  const normalizedLast = lastText.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (!state.asking && /(despues|mas tarde|luego).*(volvemos|volver|retomar|retomamos|regresar)|(?:volvemos|volver|retomar|retomamos|regresar).*(despues|mas tarde|luego)/.test(normalizedLast)) {
    const named = explicitExerciseItems(lastText)[0]?.name;
    return { reply: `Sí${named ? `, después podemos volver a ${named}` : ", si se libera la máquina"}. Cuando quieras retomarlo, decime “volvamos a ${named ?? "ese ejercicio"}” y lo agrego de nuevo al entrenamiento de hoy.`, state: EMPTY_CHAT, session: ctx.session };
  }
  if (!state.asking && /\b(volvamos|retomemos|retoma|volvamos a|quiero volver a|agregame de nuevo)\b/.test(normalizedLast)) {
    const item = explicitExerciseItems(lastText)[0];
    if (item?.known) {
      const added = await addExerciseToSession(ctx.session?.id ?? null, item.name, item.sets, item.reps, item.weightKg ?? undefined);
      return { reply: `Listo, volví a sumar ${added.name} al final de la sesión de hoy.`, state: EMPTY_CHAT, session: added.session };
    }
  }
  // Los turnos que completan una pregunta pendiente usan el estado local exacto;
  // así el modelo no reinicia el flujo ni vuelve a preguntar desde cero.
  if (state.asking) return chatTurn(lastText, state, ctx);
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
