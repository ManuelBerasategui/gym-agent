// "Mañana hago calistenia": arma otro día sin tocar el entrenamiento de hoy. "Hoy hago calistenia": cambia lo de hoy.
import { supabase } from "@/lib/supabase";
import { findExercise, FREE_TITLE, plainExercise, reportsExercise } from "@/lib/adaptive";
import { createOpenSession, loadCatalog } from "@/lib/adaptive-session";
import { parseWhen } from "@/lib/booking-chat";
import { cardioMetrics } from "@/lib/cardio";
import { isTimed } from "@/lib/effort";
import { getPrefs, setPrefs, startSession } from "@/lib/plan";
import { detectDays, detectGroup, getRoutine, parseRoutine } from "@/lib/routines";
import { ACTIVITY_NAMES, argDate, dayOf, DAY_NAMES, dayPlan, shiftDate } from "@/lib/schedule-model";
import { isQuestion, isStarting, parseSpokenSet } from "@/lib/workout-parse";
import { EMPTY_CHAT } from "@/types/gym";
import type { ChatState, DayDraft, DayKey, Exercise, ParsedRoutineItem, ScheduledRoutineItem, Session, TemplateKey, TrainingDay } from "@/types/gym";
import type { ChatContext, ChatResult } from "@/lib/chat";

type StoreRoutine = (key: TemplateKey, items: ParsedRoutineItem[], days: DayKey[], today: boolean, session: Session | null) => Promise<ChatResult>;
const DEFAULTS = { calisthenics: ["Flexiones de brazos", "Dominadas", "Elevación de piernas"], cardio: ["Correr"] };
/** En medio del armado de la rutina, los días y actividades contestan esas preguntas. La primera pregunta no cuenta. */
const inSetup = (state: ChatState) => Boolean(state.asking?.startsWith("setup") && state.asking !== "setup_start");
const ASK_AGAIN = "Decime otro, o “listo” si ya está.";

/** Otro día, dicho una sola vez: "mañana", "pasado", "el viernes". "Los viernes" es la rutina semanal y va por otro lado. */
export function laterDate(text: string, today = argDate()): string | null {
  const t = plainExercise(text);
  if (/\b(hoy|ahora|los|todos)\b/.test(t)) return null;
  const { date } = parseWhen(t.replace(/\b(?:a|en) la manana\b/g, ""), today);
  return date && date > today ? date : null;
}

const dayLabel = (date: string) => date === shiftDate(argDate(), 1) ? "mañana" : date === argDate() ? "hoy" : `el ${DAY_NAMES[dayOf(date)]}`;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function itemLine(i: ScheduledRoutineItem): string {
  if (i.modality === "cardio") return `${i.name} ${i.reps} min`;
  return `${i.name} ${i.sets}×${i.reps}${isTimed({ name: i.name, modality: i.modality as Exercise["modality"] }) ? " segundos" : ""}${i.weightKg ? ` · ${String(i.weightKg).replace(".", ",")} kg` : ""}`;
}

function toItem(e: Exercise, text = ""): ScheduledRoutineItem {
  const said = parseSpokenSet(text), seconds = cardioMetrics(text).durationSeconds, cardio = e.modality === "cardio";
  const reps = cardio ? seconds ? Math.round(seconds / 60) : e.defaultReps : isTimed(e) && seconds ? seconds : said.reps ?? e.defaultReps;
  return { exerciseId: e.id, name: e.name, sets: cardio ? 1 : said.sets ?? e.defaultSets, reps: Math.max(1, reps),
    weightKg: e.modality === "calisthenics" || cardio ? 0 : said.weightKg ?? e.defaultWeightKg, modality: e.modality, equipment: e.equipment };
}

/** Todos los ejercicios que nombró: "dominadas 4x8, fondos y plancha 45 segundos". */
export async function readItems(text: string): Promise<ScheduledRoutineItem[]> {
  const catalog = await loadCatalog(), items: ScheduledRoutineItem[] = [];
  for (const piece of text.split(/\n|;|:|,(?!\d)|\.(?!\d)|\s(?:y|e|después|despues|luego|más|mas)\s(?!medi)/i)) {
    // "Soga" sola es saltar; con tríceps o polea es el accesorio.
    const found = findExercise(/\b(triceps|polea|jalon|extension|curl|face)\b/.test(plainExercise(piece)) ? piece : piece.replace(/\b(?:la )?(?:soga|cuerda)\b/i, "saltar la soga").replace(/salt\S* saltar/i, "saltar"), catalog, null);
    if (!found) continue;
    const item = toItem(found.exercise, piece), at = items.findIndex((i) => i.exerciseId === item.exerciseId);
    if (at >= 0) items[at] = item; else items.push(item);
  }
  return items;
}

async function saveDay(date: string, day: TrainingDay | null, items: ScheduledRoutineItem[]): Promise<void> {
  const prefs = await getPrefs(), today = argDate();
  const kept = Object.fromEntries(Object.entries(prefs.trainingExtraItems).filter(([key]) => !/^\d{4}-/.test(key) || key >= today));
  await setPrefs({ trainingOverrides: { ...prefs.trainingOverrides, [date]: day }, trainingExtraItems: { ...kept, [date]: items } });
}

async function clearDay(date: string): Promise<void> {
  const prefs = await getPrefs(), overrides = { ...prefs.trainingOverrides }, items = { ...prefs.trainingExtraItems };
  delete overrides[date]; delete items[date];
  await setPrefs({ trainingOverrides: overrides, trainingExtraItems: items });
}

const activityOf = (items: ScheduledRoutineItem[]): "cardio" | "calisthenics" => items.every((i) => i.modality === "cardio") ? "cardio" : "calisthenics";
const noLoad = (i: ScheduledRoutineItem) => i.modality === "cardio" || i.modality === "calisthenics";
const defaultsFor = async (activity: DayDraft["activity"]) => {
  const catalog = await loadCatalog();
  return DEFAULTS[activity].flatMap((name) => { const e = catalog.find((x) => x.name === name); return e ? [toItem(e)] : []; });
};
const wantsSuggestion = (t: string) => /\b(armal[ao]|armamel[ao]|recomenda\w*|elegi vos|vos eleg\w*|no se|cualquiera|la que quieras)\b/.test(t);

export async function planDayTurn(text: string, state: ChatState, ctx: ChatContext, storeRoutine: StoreRoutine): Promise<ChatResult | null> {
  if (isQuestion(text) || inSetup(state)) return null;
  const t = plainExercise(text), { session } = ctx, draft = state.asking === "plan_day" ? state.dayDraft : undefined;
  const say = (reply: string, next: ChatState = EMPTY_CHAT): ChatResult => ({ reply, state: next, session });
  const later = laterDate(text);

  if (draft && !(later && (later !== draft.date || detectGroup(text)))) {
    const when = dayLabel(draft.date);
    const finish = (items: ScheduledRoutineItem[]) => say(`Listo, ${when} te la dejo cargada:\n${items.map((i) => `• ${itemLine(i)}`).join("\n")}`);
    if (/\b(cancela\w*|olvidate|dejalo|mejor nada)\b/.test(t)) { await clearDay(draft.date); return say(`Dale, dejé ${when} como estaba.`); }
    if (wantsSuggestion(t)) { const items = await defaultsFor(draft.activity); await saveDay(draft.date, { kind: "activity", activity: draft.activity }, items); return finish(items); }
    if (!/\b(hoy|ahora)\b/.test(t) && !reportsExercise(text)) {
      const more = await readItems(text);
      if (more.length) {
        const items = [...draft.items.filter((i) => !more.some((m) => m.exerciseId === i.exerciseId)), ...more];
        const activity = activityOf(items);
        await saveDay(draft.date, { kind: "activity", activity }, items);
        if (/\b(nada mas|eso es todo|y listo|y ya esta)\b/.test(t)) return finish(items);
        return say(`Anotado para ${when}: ${more.map(itemLine).join(", ")}. ${ASK_AGAIN}`, { ...EMPTY_CHAT, asking: "plan_day", dayDraft: { ...draft, activity, items } });
      }
      if (/^(listo|nada mas|eso es todo|eso|ya esta|con eso|no|nada|asi esta bien|terminamos|fin|dale|ok|si)\b/.test(t))
        return draft.items.length ? finish(draft.items) : say(`Dale. ${cap(when)} te espera ${ACTIVITY_NAMES[draft.activity].toLowerCase()}; cuando arranques me decís qué hacés.`);
    }
    // Cambió de tema: lo ya anotado para ese día queda guardado.
    return null;
  }

  if (!later || reportsExercise(text)) {
    const weekly = reportsExercise(text) || !/\b(los|todos los|cada)\b/.test(t) ? null : /\b(calistenia|peso corporal)\b/.test(t) ? "calisthenics" as const : /\bcardio\b/.test(t) ? "cardio" as const : null;
    const days = weekly ? detectDays(text) : [];
    if (!weekly || !days.length || detectGroup(text)) return null;
    // "Los lunes hago calistenia": cambia ese día todas las semanas.
    const prefs = await getPrefs(), items = await readItems(text), plan = { ...prefs.plan }, habits = { ...prefs.activityHabits }, extra = { ...prefs.trainingExtraItems };
    const moved: string[] = [];
    for (const day of days) {
      const key = plan[day];
      if (key) moved.push((await getRoutine(key)).title.toLowerCase());
      plan[day] = null; habits[day] = { activity: weekly, time: prefs.notifyTime }; extra[day] = items.length ? items : await defaultsFor(weekly);
    }
    await setPrefs({ plan, activityHabits: habits, trainingExtraItems: extra });
    return say(`Listo, los ${days.map((d) => DAY_NAMES[d]).join(" y ")} ${ACTIVITY_NAMES[weekly].toLowerCase()}: ${extra[days[0]]!.map(itemLine).join(", ")}.${moved.length ? ` Va en lugar de ${[...new Set(moved)].join(" y ")}.` : ""} Si querés otros ejercicios, decímelos.`);
  }
  const when = dayLabel(later), prefs = await getPrefs(), before = dayPlan(prefs, later);
  const instead = before?.kind === "gym" ? ` Es solo por ese día, en lugar de ${(await getRoutine(before.key)).title.toLowerCase()}.` : "";
  if (/\b(descans\w*|no (?:voy|entreno|puedo|hago nada))\b/.test(t)) { await saveDay(later, null, []); return say(`Listo, ${when} queda de descanso. El resto de tu semana sigue igual.`); }

  const items = await readItems(text), activity = /\b(calistenia|peso corporal)\b/.test(t) ? "calisthenics" : /\bcardio\b/.test(t) ? "cardio" : null;
  if (activity || (items.length && items.every(noLoad))) {
    if (items.length === 1 && /^Bicicleta/.test(items[0].name)) {
      const outdoor = items[0].name === "Bicicleta al aire libre" || /\b(salgo|salir|calle|ruta|libre|afuera)\b/.test(t);
      await saveDay(later, { kind: "activity", activity: outdoor ? "bike_outdoor" : "bike_fixed" }, []);
      return say(`Listo, ${when} te dejo ${outdoor ? "bicicleta al aire libre" : "bicicleta fija"}.${instead} Lo de hoy no lo toqué.`);
    }
    const kind = items.length ? activityOf(items) : activity!;
    await saveDay(later, { kind: "activity", activity: kind }, items);
    const next: ChatState = { ...EMPTY_CHAT, asking: "plan_day", dayDraft: { date: later, activity: kind, items } };
    return items.length ? say(`Anotado para ${when}: ${items.map(itemLine).join(", ")}.${instead} ${ASK_AGAIN}`, next)
      : say(`Dale, ${when} ${ACTIVITY_NAMES[kind].toLowerCase()}.${instead} ¿Qué ejercicios hacés? Decímelos juntos o de a uno.`, next);
  }

  const dictated = parseRoutine(text), group = detectGroup(text, dictated);
  if (group && dictated.length >= 2) return storeRoutine(group, dictated, [dayOf(later)], false, session);
  if (items.length || dictated.length) return say(`Para dejarte armado ${when}, decime el grupo y los ejercicios juntos. Por ejemplo: “${when} espalda: jalón 4x10 y remo 3x12”. Lo de hoy no lo toqué.`);
  if (group) {
    const routine = await getRoutine(group);
    if (!routine.items.length) return null;
    await saveDay(later, { kind: "gym", key: group }, []);
    return say(`Listo, ${when} te toca ${routine.title.toLowerCase()}: ${routine.items.map((i) => i.name).join(", ")}.${before?.kind === "gym" && before.key !== group ? instead : ""} Si querés cambiar algo, decímelo.`);
  }
  return null;
}

/** "Hoy hago calistenia": deja de lado los pendientes del plan y arranca con eso. Lo que ya tiene series no se toca. */
export async function todayActivityTurn(text: string, state: ChatState, ctx: ChatContext): Promise<ChatResult | null> {
  if (isQuestion(text) || reportsExercise(text) || inSetup(state) || state.asking === "plan_day") return null;
  const t = plainExercise(text), today = argDate();
  const chosen = state.asking === "building_first" ? state.dayDraft : undefined;
  const named = /\b(calistenia|peso corporal)\b/.test(t) ? "calisthenics" as const : /\bcardio\b/.test(t) ? "cardio" as const : null;
  const suggest = Boolean(chosen) && wantsSuggestion(t);
  // "Lagartijas, fondos y plancha": con varios juntos queda armada; con uno solo se va ejercicio por ejercicio.
  const listed = chosen && !suggest && !named ? await readItems(text) : [], several = listed.length > 1 && listed.every(noLoad);
  if (!suggest && !several && !(named && !laterDate(text) && !/\b(no|semana|lunes|martes|miercoles|jueves|viernes|sabados?|domingos?|manana)\b/.test(t) && (isStarting(text) || /\bhoy\b/.test(t) || t.split(" ").length <= 3))) return null;
  const activity = named ?? chosen!.activity;
  let { session } = ctx;
  const ids = session?.exercises.map((e) => e.id) ?? [];
  const { data: logged } = ids.length ? await supabase.from("sets").select("id").in("session_exercise_id", ids).limit(1) : { data: [] };
  // Con series hechas, lo de hoy sigue abierto: solo se pregunta qué suma.
  if (session && logged?.length) return { reply: activity === "cardio" ? "Dale, sumamos cardio. ¿Qué vas a hacer: correr, bici, cinta?" : "Dale, sumamos calistenia. ¿Con qué ejercicio seguís?", state: EMPTY_CHAT, session };

  const said = several ? listed : suggest ? await defaultsFor(activity) : await readItems(text), planned = dayPlan(await getPrefs(), today);
  const own = planned?.kind === "activity" && planned.activity === activity;
  if (session && !(own && !said.length)) {
    const { error } = await supabase.from("sessions").delete().eq("id", session.id);
    if (error) throw new Error(error.message);
    session = null;
  }
  if (own && !said.length) { session ??= await startSession(); }
  else if (said.length) { await saveDay(today, { kind: "activity", activity: activityOf(said) }, said); session = await startSession(); }
  if (session) {
    const first = session.exercises[0];
    return { reply: `Dale, hoy ${ACTIVITY_NAMES[activity].toLowerCase()}: ${session.exercises.map((e) => itemLine({ exerciseId: e.exercise.id, name: e.exercise.name, sets: e.targetSets, reps: e.targetReps, weightKg: e.targetWeightKg, modality: e.exercise.modality })).join(", ")}. Arrancá con ${first.exercise.name} y avisame.`, state: EMPTY_CHAT, session };
  }
  return { reply: activity === "cardio" ? "Dale, hoy cardio. ¿Qué hacés: correr, bici, cinta?" : "Dale, hoy calistenia. ¿Con qué ejercicio arrancás?",
    state: { ...EMPTY_CHAT, asking: "building_first", dayDraft: { date: today, activity, items: [] } }, session: await createOpenSession(FREE_TITLE) };
}
