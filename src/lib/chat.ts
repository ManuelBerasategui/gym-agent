import { argDate } from "@/lib/schedule-model";
import { dayOffset, nowDate } from "@/lib/clock";
import { INVERTED, readGrip } from "@/lib/grip";
import { ensureNamed, ensureOwn } from "@/lib/own-exercises";
import { planDayTurn, todayActivityTurn } from "@/lib/plan-day";
import { supabase } from "@/lib/supabase";
import { ensureAuth, loadSession, swapExercise, addExerciseToSession } from "@/lib/gym";
import { findTodaySession, startSession } from "@/lib/plan";
import { argDay, DAY_NAMES, daysLabel, detectDays, detectGroup, getRoutine, parseRoutine, recommendedFullBodyPool, routineLine, ROUTINE_KEYS, routineToToday, saveRoutine } from "@/lib/routines";
import { getPrefs, setPrefs } from "@/lib/plan";
import { interpretVoice } from "@/lib/agent";
import { logVoiceEntry, matchExercise, wordsToDigits } from "@/lib/voice";
import { BUILDING_TITLE, countedExercises, currentSessionExercise, fixDictation, isExerciseDone, isFirstSetOfDay, isOpenSession, plainExercise, reportsExercise, shouldAskWarmup, WARMUP_QUESTION } from "@/lib/adaptive";
import { activateExercise, loadCatalog, createOpenSession, findReportedExercise, resetSavedRoutine } from "@/lib/adaptive-session";
import { foodFactTurn } from "@/lib/food-chat";
import { isNo, isQuestion, isYes, mentionsPain } from "@/lib/workout-parse";
import { closeReply, workoutTurn } from "@/lib/workout-turn";
import type { AgentBoot, ChatMessage, ChatState, DailyBrief, DayKey, ParsedRoutineItem, Routine, Session, TemplateKey, UserPrefs, VoiceEntry } from "@/types/gym";
import { EMPTY_CHAT } from "@/types/gym";
import { bookingTurn } from "@/lib/booking-chat";
import { bikeTurn } from "@/lib/bike-chat";
import type { CardioPoint } from "@/types/gym";
import type { ScheduledRoutineItem } from "@/types/gym";
import { answerDayLog } from "@/lib/day-log";
import { acceptedToday, exerciseTip } from "@/lib/day-plan";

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

export type ChatContext = { session: Session | null; brief: DailyBrief; currentExerciseId?: string; trackedRoute?: CardioPoint[] };
export type ChatResult = {
  reply: string; state: ChatState; session: Session | null; finished?: boolean;
  /** Rutina que se acaba de guardar (para mostrar "Rutina lista"). routineToday: quedó cargada como el entrenamiento de hoy. */
  routine?: Routine; routineToday?: boolean; routineReady?: boolean;
};

const GROUP_NAMES: Record<TemplateKey, string> = { push: "pecho, hombro y tríceps", pull: "espalda y bíceps", legs: "piernas", full: "Full body" };

const WEEK_KEYS: DayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
function setupDays(count: number): DayKey[] {
  const today = new Date(nowDate().toLocaleString("en-US", { timeZone: "America/Argentina/Buenos_Aires" })).getDay();
  const offsets = count <= 2 ? [0, 3] : count === 3 ? [0, 2, 4] : count === 4 ? [0, 1, 3, 5] : count === 5 ? [0, 1, 2, 4, 5] : count === 6 ? [0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6];
  return offsets.map((offset) => WEEK_KEYS[(today + offset) % 7]);
}

async function finishRoutineSetup(state: ChatState, ctx: ChatContext): Promise<ChatResult> {
  const prefs = await getPrefs(), setup = state.routineSetup ?? {};
  const days = setupDays(prefs.profile.daysPerWeek ?? 3);
  const plan = { ...prefs.plan };
  const extras: UserPrefs["trainingExtras"] = {};
  const extraItems: UserPrefs["trainingExtraItems"] = {};
  const groups: TemplateKey[] = setup.groups?.length ? setup.groups : setup.split === "full" ? ["full"] : ["push", "pull", "legs"];
  const lines: string[] = [];
  let extraNames: string[] = [];
  let extraScheduledDays: DayKey[] = [];
  if (setup.extras?.length && !setup.extraDraft?.exerciseIds.length) {
    const names = [
      ...(setup.extras.includes("cardio") ? [setup.cardioType === "bike" ? "Bicicleta al aire libre" : "Correr"] : []),
      ...(setup.extras.includes("calisthenics") ? ["Flexiones de brazos", "Fondos en paralelas", "Dominadas"] : []),
    ];
    const found = await Promise.all(names.map((name) => findReportedExercise(name)));
    setup.extraDraft = { exerciseIds: found.filter((item): item is NonNullable<typeof item> => Boolean(item)).map((item) => item.id), daysPerWeek: setup.extraDraft?.daysPerWeek ?? (setup.extras.includes("cardio") ? 2 : 1) };
  }
  if (setup.extraDraft?.exerciseIds.length) {
    const { data, error } = await supabase.from("exercises").select("id,name,default_sets,default_reps,default_weight_kg,modality,equipment")
      .in("id", setup.extraDraft.exerciseIds);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as { id: string; name: string; default_sets: number; default_reps: number; default_weight_kg: number; modality?: string; equipment?: string }[];
    const items: ScheduledRoutineItem[] = rows.map((exercise) => ({ exerciseId: exercise.id, name: exercise.name,
      sets: exercise.default_sets, reps: exercise.default_reps, weightKg: Number(exercise.default_weight_kg),
      modality: exercise.modality, equipment: exercise.equipment }));
    extraNames = items.map((item) => item.name);
    const gymDays = setup.gym ? days : [];
    const freeDays = WEEK_KEYS.filter((day) => !gymDays.includes(day));
    const requestedExtraDays = setup.extraDraft.daysPerWeek ?? 1;
    let extraDays: DayKey[];
    if (setup.weeklyDays === 0) extraDays = gymDays.slice(0, requestedExtraDays);
    else if (setup.gym && setup.extras?.includes("cardio")) {
      const targetTotalDays = setup.weeklyDays ?? gymDays.length + requestedExtraDays;
      const newDaysNeeded = Math.max(0, targetTotalDays - gymDays.length);
      const addedDays = freeDays.slice(0, Math.min(freeDays.length, newDaysNeeded, requestedExtraDays));
      extraDays = [...addedDays, ...gymDays.slice(0, Math.max(0, requestedExtraDays - addedDays.length))];
    } else extraDays = setup.gym ? freeDays.slice(0, Math.min(freeDays.length, requestedExtraDays)) : setupDays(requestedExtraDays);
    extraScheduledDays = extraDays;
    for (const day of extraDays) extraItems[day] = items;
  }
  if (setup.gym) {
    for (const day of WEEK_KEYS) plan[day] = null;
    days.forEach((day, index) => { plan[day] = groups[index % groups.length]; });
    if (extraNames.length) for (const day of Object.keys(extraItems) as DayKey[]) extras[day] = [];
    const habits = { ...prefs.activityHabits };
    for (const day of extraScheduledDays) {
      if (plan[day]) continue;
      const items = extraItems[day] ?? [];
      if (items.length) habits[day] = { activity: items.some((item) => item.modality === "cardio") ? "cardio" : "calisthenics", time: prefs.notifyTime };
    }
    for (const group of [...new Set(days.map((day, index) => plan[day] ?? groups[index % groups.length]))]) {
      const groupDays = days.filter((day) => plan[day] === group);
      let routine = await getRoutine(group);
      if (!routine.custom && group === "full") {
        await saveRoutine("full", await recommendedFullBodyPool(), groupDays, "Full body");
        routine = await getRoutine("full");
      } else if (!routine.custom) {
        const strength = prefs.profile.goal === "strength", endurance = prefs.profile.goal === "endurance";
        const volumeSets = (prefs.profile.daysPerWeek ?? 3) <= 2 ? 4 : (prefs.profile.daysPerWeek ?? 3) >= 5 ? 2 : 3;
        const planned = routine.items.map((item) => {
          const compound = /(sentadilla|prensa|press|peso muerto|remo|jal[oó]n)/i.test(item.name);
          return { name: item.name, sets: strength && compound ? Math.min(4, volumeSets + 1) : volumeSets,
            reps: strength ? compound ? 6 : 10 : endurance ? compound ? 12 : 15 : compound ? 10 : 12,
            weightKg: item.weightKg, known: true };
        });
        routine = await saveRoutine(group, planned, groupDays, routine.title);
      }
      lines.push(group === "full" ? `Full body: ${routine.items.map((item) => routineLine(item)).join(", ")}` :
        `${GROUP_NAMES[group]}: ${routine.items.map((item) => routineLine(item)).join(", ")}`);
    }
    await setPrefs({ plan, activityHabits: habits, trainingExtras: extras, trainingExtraItems: extraItems });
  } else {
    for (const day of days) plan[day] = null;
    const habits = { ...prefs.activityHabits };
    const extraDays = setupDays(setup.extraDraft?.daysPerWeek ?? 1);
    extraScheduledDays = extraDays;
    for (const day of extraDays) {
      const items = extraItems[day] ?? [];
      extraItems[day] = items;
      if (items.length) habits[day] = { activity: items.some((item) => item.modality === "cardio") ? "cardio" : "calisthenics", time: prefs.notifyTime };
    }
    await setPrefs({ plan, activityHabits: habits, trainingExtras: extras, trainingExtraItems: extraItems });
    return { reply: `Listo. Organicé tus actividades${extraNames.length ? `: ${extraNames.join(", ")} ${daysLabel(extraScheduledDays)}.` : ""} Si querés cambiar algo, decímelo por audio o mensaje.`, state: { ...EMPTY_CHAT, asking: "routine_ready", routineSetup: setup }, session: ctx.session, routineReady: true };
  }
  const detail = lines.length ? `\n${lines.join("\n")}` : "";
  const extraText = extraNames.length ? ` También sumé ${extraNames.join(", ")} ${daysLabel(extraScheduledDays)}.` : "";
  const fullBodyNote = groups.includes("full") ? " Cada sesión Full body rota ejercicios para trabajar todo el cuerpo." : "";
  return { reply: `Listo, te armé la rutina.${detail}${extraText}${fullBodyNote}\nTodo lo que quieras cambiar, decímelo por audio o mensaje.${groups.includes("full") ? "" : " ¿Querés repetir estos ejercicios en todos tus entrenamientos o preferís que vayamos variando?"}`, state: { ...EMPTY_CHAT, asking: groups.includes("full") ? "routine_ready" : "setup_variety", routineSetup: setup }, session: ctx.session, routineReady: groups.includes("full") };
}

async function routineSetupTurn(text: string, state: ChatState, ctx: ChatContext): Promise<ChatResult | null> {
  const t = plainExercise(text);
  const setup = state.routineSetup ?? {};
  const askGroups = (next: ChatState["routineSetup"] = setup): ChatResult => ({
    reply: "Elegí Full body si querés entrenar todo el cuerpo en cada sesión. Si preferís dividir, marcá todos los grupos que quieras incluir y tocá Continuar.",
    state: { ...state, asking: "setup_split", routineSetup: next }, session: ctx.session,
  });
  const askExtras = (next: ChatState["routineSetup"] = setup): ChatResult => ({
    reply: "¿Querés sumar cardio, calistenia o las dos cosas algunos días? Podés elegir abajo.",
    state: { ...state, asking: "setup_extras", routineSetup: next }, session: ctx.session,
  });
  const askExerciseChoice = (next: ChatState["routineSetup"] = setup): ChatResult => ({
    reply: "¿Ya sabés qué ejercicios querés hacer o preferís que te los recomiende?",
    state: { ...state, asking: "setup_exercise_choice", routineSetup: next }, session: ctx.session,
  });
  if (state.asking === "setup_start" && parseRoutine(text).length >= 2) return routineSetupTurn(text, { ...state, asking: "setup_existing_details", routineSetup: { mode: "existing", gym: true } }, ctx);
  if (state.asking === "setup_start" && (isYes(text) || /\btengo\b/.test(t) && !/\bno tengo\b/.test(t)) || /^(?:si )?(?:ya )?tengo (?:una |mi )?rutina$/.test(t)) return {
    reply: "Genial. No hace falta que me la dictes: la vamos armando mientras entrenás. Vos me contás qué hacés y yo la guardo. ¿Hoy bajás al gimnasio?",
    state: { ...EMPTY_CHAT, asking: "building_today" }, session: ctx.session,
  };
  if (state.asking === "setup_start" && isNo(text)) return routineSetupTurn("armame una rutina", EMPTY_CHAT, ctx);
  const dictated = text.match(/^tengo una rutina para hoy\.?\s*quiero que la cargues:\s*(.+)$/i);
  if (dictated?.[1]) return routineSetupTurn(dictated[1], { ...state, asking: "setup_existing_details", routineSetup: { mode: "existing", gym: true } }, ctx);
  if (state.asking === "setup_cardio_choice") {
    const next = { ...setup, cardioType: /^(si|si|bicicleta|dale|cambiar|si bicicleta)$/.test(t) || /bicicleta/.test(t) ? "bike" as const : "run" as const };
    return finishRoutineSetup({ ...state, routineSetup: next }, ctx);
  }
  if (state.asking === "setup_cardio_frequency") {
    const count = /\b(dos|2)\b/.test(t) ? 2 : /\b(uno?|una|1)\b/.test(t) ? 1 : null;
    if (!count) return { reply: "Elegí uno o dos días de cardio por semana.", state, session: ctx.session };
    const prefs = await getPrefs();
    const baseDays = prefs.profile.daysPerWeek ?? 3;
    const weeklyDays = count === 2 ? Math.max(5, baseDays) : baseDays + 1;
    return { reply: `Dale, sumo cardio ${count === 1 ? "un" : "dos"} día${count === 1 ? "" : "s"}. ¿Preferís salir a correr o andar en bicicleta?`,
      state: { ...state, asking: "setup_cardio_choice", routineSetup: { ...setup, weeklyDays, extraDraft: { exerciseIds: [], daysPerWeek: count } } }, session: ctx.session };
  }
  if (state.asking === "setup_schedule") {
    const accepted = /^(si|dale|me sirve|si me sirve|vamos|ok|perfecto)$/.test(t);
    const suggestedDays = setup.extras?.includes("cardio") ? 5 : 4;
    return finishRoutineSetup({ ...state, routineSetup: { ...setup, weeklyDays: accepted ? suggestedDays : 0 } }, ctx);
  }
  if (state.asking === "setup_existing_details") {
    const items = parseRoutine(text);
    if (!items.length) return { reply: "Contame qué vas a hacer hoy: el grupo y los ejercicios, por ejemplo “pecho: press plano, press inclinado y fondos”. Si sabés las series y repeticiones, agregalas; si no, las completamos después.", state, session: ctx.session };
    const group = detectGroup(text, items);
    if (!group) return { reply: "¿Qué grupo vas a entrenar hoy: pecho, hombros y tríceps; espalda y bíceps; piernas; o Full body?", state, session: ctx.session };
    const saved = await saveRoutine(group, items, [argDay(0)]);
    const todaySession = await routineToToday(group);
    return { reply: `Listo, guardé lo de hoy como ${saved.title}: ${saved.items.map((item) => routineLine(item)).join(", ")}. Ya aparece en tu entrenamiento de hoy.`, state: { ...EMPTY_CHAT, asking: "routine_ready", routineSetup: { mode: "existing", gym: true } }, session: todaySession, routine: saved, routineToday: true };
  }
  if (state.asking === "setup_gym") {
    if (/^(si|dale|obvio|quiero)$/.test(t)) return askGroups({ ...setup, gym: true });
    if (/^(no|nop)$/.test(t)) {
      return askExtras({ ...setup, gym: false, groups: [] });
    }
    return { reply: "¿Querés entrenar en el gimnasio? Respondé sí o no.", state, session: ctx.session };
  }
  if (state.asking === "setup_split") {
    const groups: TemplateKey[] = /\b(full\s*body|cuerpo completo|todo el cuerpo)\b/.test(t) ? ["full"] : [
      ...(/\b(pecho|hombro|triceps|push)\b/.test(t) ? ["push" as const] : []),
      ...(/\b(espalda|biceps|pull)\b/.test(t) ? ["pull" as const] : []),
      ...(/\b(pierna|piernas|legs)\b/.test(t) ? ["legs" as const] : []),
    ];
    if (!groups.length) return askGroups({ ...setup, gym: true });
    return askExtras({ ...setup, gym: true, split: groups.includes("full") ? "full" : "split", groups });
  }
  if (state.asking === "setup_extras") {
    const both = /\b(ambos|las dos|todo)\b/.test(t) || /^(si|dale|obvio|quiero|sumemos|de una)$/.test(t);
    const extras: ("cardio" | "calisthenics")[] = both ? ["cardio", "calisthenics"] : [
      ...(/\b(cardio|bicicleta|correr)\b/.test(t) ? ["cardio" as const] : []),
      ...(/\b(calisthenia|calisthenics|lagartija|flexion|dominada)\b/.test(t) ? ["calisthenics" as const] : []),
    ];
    if (extras.includes("cardio")) return {
      reply: "¿Querés hacer cardio uno o dos días por semana?",
      state: { ...state, asking: "setup_cardio_frequency", routineSetup: { ...setup, extras } }, session: ctx.session,
    };
    if (extras.includes("calisthenics")) {
      const next = { ...state, routineSetup: { ...setup, extras } };
      const prefs = await getPrefs();
      if (setup.gym && (prefs.profile.daysPerWeek ?? 3) <= 3) return { reply: "Con gimnasio y calistenia, te sugiero repartirlo en 4 días para tener tiempo de recuperarte. ¿Te sirve?", state: { ...next, asking: "setup_schedule" }, session: ctx.session };
      return finishRoutineSetup(next, ctx);
    }
    if (/^(no|nop|ahora no|ninguno|ninguna)$/.test(t)) return finishRoutineSetup({ ...state, routineSetup: { ...setup, extras: [] } }, ctx);
    return { reply: "Elegí cardio, calistenia, ambos o ninguno.", state, session: ctx.session };
  }
  if (state.asking === "setup_extra_details") {
    const normalized = wordsToDigits(text);
    const daysMatch = normalized.match(/\b(\d{1,2})\s*(?:dias?|veces?)\b/);
    const standaloneDays = setup.extraDraft ? normalized.trim().match(/^(\d{1,2})$/) : null;
    const parsedDays = daysMatch ? Number(daysMatch[1]) : standaloneDays ? Number(standaloneDays[1]) : undefined;
    const exerciseIds = setup.extraDraft?.exerciseIds ?? [];
    if (!exerciseIds.length) {
      const exerciseText = normalized.replace(/\b\d{1,2}\s*(?:dias?|veces?)(?:\s*(?:a la|por)\s+semana)?\b/g, " ")
        .replace(/\b(quiero|sumar|sumemos|agregar|agreguemos|hacer|hacemos|voy|a la semana|por semana|cada|semana|dias?|veces?|cardio|calistenia|tambien|algunos|algunas|ejercicios?)\b/g, " ");
      const parts = exerciseText.split(/,|\s+y\s+|\s+o\s+/).map((part) => part.trim()).filter((part) => part.length >= 3);
      for (const part of parts) {
        const exercise = await findReportedExercise(part);
        if (exercise && exercise.modality && ["cardio", "calisthenics"].includes(exercise.modality) && !exerciseIds.includes(exercise.id)) exerciseIds.push(exercise.id);
      }
    }
    if (!exerciseIds.length) return { reply: "No llegué a identificar los ejercicios. Decime sus nombres y cuántos días por semana querés hacerlos; por ejemplo, “correr y lagartijas, 2 días”.", state, session: ctx.session };
    if (!parsedDays && !setup.extraDraft?.daysPerWeek) return {
      reply: "Ya anoté qué ejercicios querés sumar. ¿Cuántos días por semana los querés hacer?",
      state: { ...state, routineSetup: { ...setup, extraDraft: { exerciseIds } } }, session: ctx.session,
    };
    const daysPerWeek = parsedDays ?? setup.extraDraft?.daysPerWeek ?? 1;
    if (daysPerWeek < 1 || daysPerWeek > 7) return { reply: "Elegí entre 1 y 7 días por semana.", state, session: ctx.session };
    const next = { ...state, routineSetup: { ...setup, extraDraft: { exerciseIds, daysPerWeek } } };
    return setup.gym ? askExerciseChoice(next.routineSetup) : finishRoutineSetup(next, ctx);
  }
  if (state.asking === "setup_exercise_choice") {
    if (/\b(recomend|armala|vos eleg|no se|no sé|elegi vos|elegí vos)\b/.test(t)) return finishRoutineSetup(state, ctx);
    if (/\b(ya se|ya sé|los se|los sé|tengo los ejercicios|te los digo|te cuento)\b/.test(t)) return {
      reply: "Dale. Mandame por audio o texto los ejercicios y, si sabés, series, repeticiones y peso. Si elegiste varios grupos, nombrá a cuál corresponde cada uno. Ejemplo: “piernas: sentadilla 3×8 con 40 kilos y prensa 3×10”.",
      state: { ...state, asking: "setup_routine_details" }, session: ctx.session,
    };
    return { reply: "Elegí si ya tenés ejercicios o si querés que te los recomiende.", state, session: ctx.session };
  }
  if (state.asking === "setup_routine_details") {
    const parsed = parseRoutine(text);
    const group = detectGroup(text) ?? (setup.groups?.length === 1 ? setup.groups[0] : setup.split === "full" ? "full" : null);
    if (!group) return { reply: "Decime a qué grupo corresponde esa rutina (pecho, espalda, piernas o Full body).", state, session: ctx.session };
    let items = parsed;
    if (!items.length) {
      const pieces = text.split(/,|\s+y\s+|\n/).map((part) => part.trim()).filter((part) => part.length > 2);
      const found = await Promise.all(pieces.map((part) => findReportedExercise(part)));
      items = found.filter((exercise): exercise is NonNullable<typeof exercise> => Boolean(exercise)).map((exercise) => ({
        name: exercise.name, sets: exercise.defaultSets, reps: exercise.defaultReps, weightKg: exercise.defaultWeightKg, known: true,
      }));
    }
    if (!items.length) return { reply: "No reconocí los ejercicios. Probá con sus nombres, separados por coma, y agregá series, repeticiones y peso si los sabés.", state, session: ctx.session };
    const prefs = await getPrefs();
    await saveRoutine(group, items, setupDays(prefs.profile.daysPerWeek ?? 3));
    return finishRoutineSetup(state, ctx);
  }
  if (/^(ya )?tengo una rutina\b/.test(t) && !parseRoutine(text).length || /^(quiero contarte mi rutina|quiero contarte la rutina)$/.test(t)) return {
    reply: "Dale. ¿Qué vas a hacer hoy? Dictame el grupo y los ejercicios; si sabés, sumá series y repeticiones. Lo guardo para tu entrenamiento de hoy.",
    state: { ...EMPTY_CHAT, asking: "setup_existing_details", routineSetup: { mode: "existing", gym: true } }, session: ctx.session,
  };
  if (/^(armame|armar|quiero que me armes|quiero una rutina|ayudame|ayudes|ayudarme|quiero que me ayudes).*(rutina|armar|entrenar)|\b(?:armar|crear|preparar|diseñar) (?:me )?una rutina\b|\barmar mi rutina\b/.test(t)) {
    const prefs = await getPrefs();
    const frequency = prefs.profile.daysPerWeek ? `Veo que pensás entrenar ${prefs.profile.daysPerWeek} días por semana. ` : "";
    return { reply: `${frequency}¿Preferís una rutina Full body, donde entrenás todo el cuerpo cada día, o dividirla por grupos musculares? Elegí una opción.`, state: { ...EMPTY_CHAT, asking: "setup_split", routineSetup: { mode: "plan", gym: true } }, session: ctx.session };
  }
  return null;
}

/** Lo que se puede resolver sin la IA: armar la rutina, registrar y cambiar de ejercicio. */
async function adaptiveTurn(text: string, state: ChatState, ctx: ChatContext): Promise<ChatResult | null> {
  const t = plainExercise(text);
  const { session, brief } = ctx;
  if (isQuestion(text)) return null;
  const key = detectGroup(text) ?? (session ? detectGroup(session.title) : null) ?? brief.templateKey;
  if (state.asking === "building_today") {
    const no = isNo(text) || /\b(hoy no|manana|mas tarde|otro dia)\b/.test(t);
    if (no) return { reply: "Dale. Cuando estés en el gimnasio escribime y arrancamos.", state: EMPTY_CHAT, session };
    if (isYes(text) || /^(si|voy|bajo|ahora|estoy|ya)\b/.test(t)) {
      const started = session ?? await createOpenSession(BUILDING_TITLE);
      const turn = await workoutTurn(text.replace(/^\s*s[ií][\s,.]+/i, ""), EMPTY_CHAT, { ...ctx, session: started });
      return turn ?? { reply: "Dale. ¿Con qué ejercicio arrancás?", state: { ...EMPTY_CHAT, asking: "building_first" }, session: started };
    }
  }
  const readyNow = !session && Boolean(brief.templateKey || brief.activity) && /^(?:(?:bueno|dale|listo|hola|che) )*(?:ya )?(?:arranco|arrancamos|arranquemos|empiezo|empezamos|empecemos|vamos|estoy en el (?:gym|gimnasio)|llegue(?: al (?:gym|gimnasio))?|estoy list[oa]|voy a entrenar|quiero entrenar|hoy entreno)(?: (?:ya|ahora|hoy|el entrenamiento|a entrenar|la rutina))*$/.test(t);
  if (state.asking === "gym_today" || readyNow) {
    const bikeText = /\b(bici|bicicleta|correr|trote|caminar|nadar)\b/.test(t) && !/\b(voy|salgo|hago|estoy|arranco|empiezo)\b/.test(t) ? `voy a hacer ${text}` : text;
    const bike = await bikeTurn(bikeText, state, ctx);
    if (bike) return bike;
    if (readyNow || /^(si|dale|voy|obvio|de una|sí)$/.test(t) || /^si (voy|entreno|hoy|al gym)/.test(t)) {
      if (!brief.templateKey && !brief.activity) return { reply: "Dale. ¿Con qué ejercicio arrancás?", state: { ...EMPTY_CHAT, asking: "building_first" }, session: session ?? await createOpenSession("Entrenamiento libre") };
      const started = await startSession(brief.templateKey ?? undefined);
      const first = currentSessionExercise(started);
      if (first && shouldAskWarmup(started, first)) return { reply: `Dale, cargué ${started.title}. Vas con ${first.exercise.name}. ${WARMUP_QUESTION}`, state: { ...EMPTY_CHAT, asking: "warmup_confirm" }, session: started };
      return { reply: `Dale, cargué ${started.title}. Ya podés arrancar con ${first?.exercise.name ?? "el primer ejercicio"}.`, state: EMPTY_CHAT, session: started };
    }
    if (/^(no|nop|hoy no|no voy|no entreno)/.test(t)) return { reply: "Dale, hoy no arrancamos. Mañana te vuelvo a preguntar.", state: EMPTY_CHAT, session };
  }
  const setup = await routineSetupTurn(text, state, ctx);
  if (setup) return setup;
  if (state.asking === "setup_variety") {
    const repeat = /^(si|siempre|igual|la misma|repetir|prefiero repetir)$/.test(t);
    const rotate = /^(no|variar|variemos|cambiar|rotar|distintas|prefiero variar)$/.test(t);
    if (!repeat && !rotate) return { reply: "¿Preferís repetirla o que te proponga variaciones?", state, session };
    await setPrefs({ routineVariety: repeat ? "repeat" : "rotate" });
    return { reply: repeat ? "Dale, mantenemos estos ejercicios en tus entrenamientos. Si querés cambiar algo, decímelo." : "Dale, dejamos esta base y te voy proponiendo cambios cuando tus entrenamientos me den información para hacerlo.", state: { ...state, asking: "routine_ready" }, session, routineReady: true };
  }
  if (state.asking === "bike_repeat") {
    const bike = await bikeTurn(text, state, ctx);
    if (bike) return bike;
  }
  if (["bike_variant", "cardio_duration", "cardio_distance", "cardio_tracking"].includes(state.asking ?? "")) {
    const bike = await bikeTurn(text, state, ctx);
    if (bike) return bike;
  }
  if (/^reset rutina(?: |$)/.test(t) && text.trim().startsWith("/")) {
    if (!key) return { reply: "¿Qué rutina querés vaciar: piernas, espalda y bíceps, pecho y hombros o cuerpo completo?", state: { ...EMPTY_CHAT, asking: "reset_routine" }, session };
    return { reply: `¿Querés vaciar la rutina guardada de ${GROUP_NAMES[key]}? Tus series registradas se conservan. Respondé “sí” para confirmar.`, state: { ...EMPTY_CHAT, asking: "reset_routine", resetRoutineKey: key }, session };
  }
  if (state.asking === "reset_routine") {
    if (!state.resetRoutineKey) {
      if (!key) return { reply: "Decime qué grupo querés vaciar.", state, session };
      return { reply: `¿Querés vaciar la rutina de ${GROUP_NAMES[key]}? Tus series registradas se conservan. Respondé “sí” para confirmar.`, state: { ...state, resetRoutineKey: key }, session };
    }
    if (/^(si|confirmo|confirmar|dale|ok)$/.test(t)) {
      const sessionKey = session ? detectGroup(session.title) : null;
      const matchesSession = session && sessionKey === state.resetRoutineKey;
      const updated = await resetSavedRoutine(state.resetRoutineKey, matchesSession ? session : null);
      return { reply: "Rutina vaciada. Conservé las series que ya registraste. Podés dictarme los ejercicios desde cero.", state: EMPTY_CHAT, session: matchesSession ? updated : session };
    }
    if (/^(no|cancelar|cancela)$/.test(t)) return { reply: "Dale, dejé la rutina como estaba.", state: EMPTY_CHAT, session };
    return { reply: "Respondé “sí” para vaciarla o “no” para cancelar.", state, session };
  }

  const bike = await bikeTurn(text, state, ctx);
  if (bike) return bike;
  // Una rutina entera dictada ("piernas: sentadilla 4x8, prensa 4x12") se guarda; no es una serie hecha.
  if (!reportsExercise(text) && parseRoutine(text).length >= 2) return null;
  return workoutTurn(text, state, ctx);
}

/** Con un plan del gimnasio, "arranco con brazos" o "el día 2" es ese día del plan y no la rutina genérica. */
async function gymDayFor(text: string): Promise<TemplateKey | null> {
  const plan = (await Promise.all(ROUTINE_KEYS.map(getRoutine))).filter((r) => r.items.some((i) => i.gym));
  if (!plan.length) return null;
  const t = plainExercise(text), number = wordsToDigits(text).match(/\bdia\s+(\d)\b/);
  if (number) return plan[+number[1] - 1]?.key ?? null;
  const said = [/pecho/, /hombro/, /espalda/, /piern/, /brazo|biceps|triceps/].filter((word) => word.test(t));
  return plan.find((r) => said.some((word) => word.test(plainExercise(r.title))))?.key ?? null;
}

async function startGroupRoutine(text: string, currentSession: Session | null, state: ChatState): Promise<ChatResult | null> {
  if (isQuestion(text) || state.asking === "routine_limitations" || state.asking === "routine_limitation_details") return null;
  const normalized = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (!/(\barranco\b|\bempiezo\b|\barrancar\b|\bempezar\b|\bvoy con\b|\bahora hago\b|\bahora arranco\b|\bhoy hago\b|\bhagamos\b|\bquiero arrancar\b|\bquiero empezar\b|\bquiero entrenar\b)/.test(normalized)) return null;
  // Si nombró un ejercicio puntual, conservar el flujo de ese ejercicio.
  if (parseRoutine(text).length) return null;
  const key = await gymDayFor(text) ?? detectGroup(text);
  if (!key) return null;
  let routine = await getRoutine(key);
  // create_routine guarda primero en la sesión de hoy. Si todavía no existe una plantilla
  // personalizada, recuperamos de ahí la rutina que el coach acaba de generar.
  if (!routine.custom && currentSession?.exercises.length && detectGroup(currentSession.title) === key) {
    await saveRoutine(key, currentSession.exercises.map((exercise) => ({
      name: exercise.exercise.name, sets: exercise.targetSets, reps: exercise.targetReps,
      weightKg: exercise.targetWeightKg, known: true,
    })), [], GROUP_NAMES[key]);
    routine = await getRoutine(key);
  }
  const session = await routineToToday(key);
  const first = session.exercises.find((exercise) => exercise.sets.length < exercise.targetSets);
  const names = routine.items.map((item) => item.name).join(", ");
  if (first && shouldAskWarmup(session, first)) return { reply: `Dale, cargué tu rutina de ${routine.title}: ${names}. Vas con ${first.exercise.name}. ${WARMUP_QUESTION}`, state: { ...EMPTY_CHAT, asking: "warmup_confirm" }, session, routine, routineToday: true };
  return { reply: `Dale, cargué tu rutina de ${routine.title}: ${names}. Arrancá con ${first?.exercise.name ?? routine.items[0]?.name ?? "el primer ejercicio"}; todavía no anoté ninguna serie.`, state: EMPTY_CHAT, session, routine, routineToday: true };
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
  const routine = await getRoutine(key);
  const nextSession = today ? await routineToToday(key) : session;
  const goalLabel = strengthGoal ? "fuerza" : enduranceGoal ? "resistencia" : "ganar músculo";
  const frequency = prefs.profile.daysPerWeek ? ` para entrenar ${prefs.profile.daysPerWeek} días por semana` : "";
  return { reply: `Listo. Te armé y guardé la rutina de ${GROUP_NAMES[key]} para ${goalLabel}${frequency}. ${routine.items.map((i) => routineLine(i)).join(", ")}. ¿Querés repetir estos ejercicios en todos tus entrenamientos o preferís que vayamos variando?`, state: { ...EMPTY_CHAT, asking: "setup_variety" }, session: nextSession };
}

/** Guarda una rutina dictada, la asigna a los días que nombró y, si es para hoy, la deja cargada. */
async function storeRoutine(key: TemplateKey, items: ParsedRoutineItem[], days: DayKey[], today: boolean, session: Session | null): Promise<ChatResult> {
  const routine = await saveRoutine(key, items, days);
  const nextSession = today ? await routineToToday(key) : session;
  const tomorrow = days.includes(argDay(1)) && !today;
  const missingKg = routine.items.filter((i) => !i.weightKg).length;
  const when = today ? "Ya la tenés cargada para hoy en Inicio." : tomorrow ? "Mañana te la dejo lista en Inicio." : routine.days.length ? `Te la voy a cargar ${daysLabel(routine.days)}.` : "Decime qué días la hacés y te la cargo esos días.";
  const reply = `Listo, guardé tu rutina de ${GROUP_NAMES[key]}:\n${routine.items.map((i) => `• ${routineLine(i)}`).join("\n")}\n${when}`
    + (missingKg ? `\nCuando hagas cada ejercicio contame con cuánto peso, así lo voy subiendo.` : "\nSi querés cambiar algo, decímelo o editala en Mi rutina.")
    + "\n¿Querés repetir estos ejercicios en todos tus entrenamientos o preferís que vayamos variando?";
  return { reply, state: { ...EMPTY_CHAT, asking: "setup_variety" }, session: nextSession, routine, routineToday: today };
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
    return { reply: "¿Qué lesión o limitación tenés y qué movimientos te indicaron evitar? Si hay dolor activo, consultá con un profesional antes de entrenar.", state: { ...state, asking: "routine_limitation_details" }, session };
  }
  if (state.asking === "routine_limitation_details" && state.routineDraft?.key) {
    return { reply: "Gracias, lo tengo en cuenta. Para adaptar la rutina con seguridad, seguí las indicaciones del profesional que te atiende. ¿Te dio el visto bueno para entrenar y una lista clara de movimientos permitidos?", state: { ...state, asking: "routine_limitations" }, session };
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
      if (mr && !mk && nums.length === 1) return finishEntry(entry, session);
      const w = wantsPlanned && planned ? planned.targetWeightKg : mk ? +mk[1] : mr ? nums.find((x) => x !== +mr[1]) ?? nums[0] : n ? +n[0] : null;
      if (w === null) return { reply: "Decime solo el número, en kilos. Ej: 40.", state, session };
      entry.weightKg = w; entry.missing = entry.missing.filter((x) => x !== "weight");
    } else {
      const r = wantsPlanned && planned ? planned.targetReps : n ? Math.round(+n[0]) : null;
      if (r === null) return { reply: "Decime solo el número de repeticiones. Ej: 8.", state, session };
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
    return closeReply(session);
  }
  // Sin señal de que hizo algo (verbo, número o ejercicio nombrado) no se asume una serie.
  const evidence = isDone || /\d/.test(wordsToDigits(userText)) || /(series?|repes|repeticiones|kilos?)/.test(t) || (matchExercise(userText, session)?.score ?? 0) >= 6;
  if (intent.type === "log" && evidence) return finishEntry(intent.entry, session);
  return { reply: "No te entendí. Contame qué hiciste, por ejemplo: \"hice 3 series de press banca con 40 kilos\".", state: EMPTY_CHAT, session };
}

async function finishEntry(entry: VoiceEntry, session: Session): Promise<ChatResult> {
  const q = nextQuestion(entry);
  if (q) return { reply: q.text, state: { pending: entry, asking: q.asking }, session };
  const r = await logVoiceEntry(entry);
  const plural = entry.sets > 1 ? `${entry.sets} series` : "1 serie";
  return { reply: `Anotado: ${plural} de ${entry.exerciseName}, ${entry.reps} × ${kg(entry.weightKg!)} kg. ${r.message}`, state: EMPTY_CHAT, session: r.session };
}


/** Respaldo sin LLM: rutinas y preguntas típicas. null = no es un pedido general. */
async function generalReply(t: string, session: Session | null): Promise<ChatResult | null> {
  const say = (reply: string, s = session): ChatResult => ({ reply, state: EMPTY_CHAT, session: s });
  if (/^(gracias|genial|dale|ok|joya|buenisimo|perfecto)\b/.test(t) && t.length < 25) return say("¡Vamos! Contame cuando hagas el próximo ejercicio.");
  if (mentionsPain(t)) return say("Pará ahí. No fuerces ese movimiento; si el dolor es fuerte o sigue, consultá a un profesional. Si querés, armamos otra cosa para hoy.");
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

/** Si ya cerró el entrenamiento, el registro de hoy sale de la última sesión del día. */
async function lastSessionToday(): Promise<Session | null> {
  const { data } = await supabase.from("sessions").select("id").eq("user_id", await ensureAuth()).eq("session_date", argDate()).order("started_at", { ascending: false }).limit(1).maybeSingle();
  return data ? loadSession(data.id) : null;
}

/** Lo que la IA necesita saber del momento: qué está haciendo, qué ya hizo y qué quedó preguntado. */
async function coachContext(state: ChatState, ctx: ChatContext) {
  const { session, brief } = ctx, current = currentSessionExercise(session);
  const saved = (await Promise.all(ROUTINE_KEYS.map(getRoutine)).catch(() => [])).filter((r) => r.custom && r.items.length);
  return {
    fecha: brief.date,
    planDeHoy: brief.isRestDay ? "descanso" : brief.title,
    preguntaPendiente: state.asking ?? null,
    datoPendiente: state.pending ? { ejercicio: state.pending.exerciseName, series: state.pending.sets, reps: state.pending.reps, kg: state.pending.weightKg } : null,
    sesion: session ? {
      titulo: session.title,
      armandoRutina: isOpenSession(session),
      ejercicioActual: current?.exercise.name ?? null,
      entradaEnCalorYaPreguntada: !isFirstSetOfDay(session),
      ejercicios: countedExercises(session).map((e) => ({
        nombre: e.exercise.name, objetivo: e.targetSets ? `${e.targetSets}x${e.targetReps} ${e.targetWeightKg}kg` : null,
        hechas: e.sets.map((s) => `${s.reps}x${s.weightKg}kg`), terminado: isExerciseDone(e), anterior: e.previous ? `${e.previous.reps}x${e.previous.weightKg}kg` : null,
      })),
    } : null,
    // La rutina ya es parte de la cuenta: el coach no tiene que pedirla.
    rutinaGuardada: saved.length ? { origen: saved.some((r) => r.items.some((i) => i.gym)) ? "la cargó el gimnasio; ya está en la cuenta, no se la pidas" : "propia; ya está en la cuenta, no se la pidas",
      dias: saved.map((r) => ({ titulo: r.title, dias: r.days.map((d) => DAY_NAMES[d]).join(", ") || "sin día fijo", ejercicios: r.items.map((i) => `${i.name}${i.gym && i.gym.label.toLowerCase() !== i.name.toLowerCase() ? ` (en el gimnasio: ${i.gym.label})` : ""} ${i.sets}x${i.reps}${i.weightKg ? ` ${i.weightKg}kg` : ""}`).join("; ") })) } : null,
    propuestasQueAcepto: acceptedToday().map((p) => p.message),
    progresoDelEjercicioActual: (current ? await exerciseTip(current) : "").trim() || null,
    reservas: "Las clases se reservan en Inicio > Reservar o por este chat. La sede ya está asignada en la cuenta. No existe ningún código para unirse.",
  };
}

/**
 * Entrada principal del chat. Lo claro se resuelve al instante; las preguntas y todo lo demás las piensa la IA
 * (Edge Function `coach`). Si la IA no está disponible, se responde con reglas.
 * `messages` incluye el último mensaje del usuario.
 */
export async function sendToCoach(messages: ChatMessage[], state: ChatState, ctx: ChatContext): Promise<ChatResult> {
  await ensureAuth();
  let lastText = fixDictation(messages[messages.length - 1]?.text ?? "");
  const fact = foodFactTurn(lastText);
  if (fact) return { reply: fact, state, session: ctx.session };
  // Lo que hizo hoy se contesta con lo guardado, serie por serie, sin pasar por la IA.
  if (/\b(hice|hicimos|llev|vengo|van|met|levant|hech|us[eé]|registr|anot|resumen)/i.test(lastText)) {
    const said = answerDayLog(lastText, ctx.session ?? await lastSessionToday(), await loadCatalog());
    if (said) return { reply: said, state, session: ctx.session };
  }
  const grip = isQuestion(lastText) || (!reportsExercise(lastText) && parseRoutine(lastText).length >= 2) ? null : readGrip(lastText, state, ctx.session);
  if (grip && "ask" in grip) return { reply: grip.ask, state: grip.state, session: ctx.session };
  if (grip) {
    if (grip.text.includes(INVERTED)) await ensureOwn(INVERTED);
    lastText = grip.text;
    if (state.asking === "grip_confirm") state = EMPTY_CHAT;
  }
  if (!isQuestion(lastText)) await ensureNamed(lastText);
  const booking = await bookingTurn(lastText, state, ctx);
  if (booking) return booking;
  const day = await planDayTurn(lastText, state, ctx, storeRoutine) ?? await todayActivityTurn(lastText, state, ctx);
  if (day) return day;
  // Si cambió de tema, el día que se estaba armando ya quedó guardado.
  if (state.asking === "plan_day" && !isQuestion(lastText)) state = EMPTY_CHAT;
  const adaptive = await adaptiveTurn(lastText, state, ctx);
  if (adaptive) return adaptive;
  const startGroup = await startGroupRoutine(lastText, ctx.session, state);
  if (startGroup) return startGroup;
  const sent = [...messages.slice(0, -1), { role: "user" as const, text: lastText }];
  const { data, error } = await supabase.functions.invoke("coach", { body: dayOffset()
    // En el día de prueba va con otro nombre: una versión del coach que no sepa de fechas lo rechaza en vez de tocar el entrenamiento de hoy.
    ? { turns: sent, day: argDate(), context: await coachContext(state, ctx) } : { messages: sent, context: await coachContext(state, ctx) } });
  if (!error && data?.reply) {
    if (data.finished) {
      const open = ctx.session ?? null;
      // La IA cierra la sesión en el servidor; acá se guarda la rutina que se venía armando.
      if (open && isOpenSession(open)) { const closed = await closeReply(await loadSession(open.id)); return { ...closed, reply: `${data.reply}` }; }
      return { reply: data.reply, state: EMPTY_CHAT, session: null, finished: true };
    }
    // Una pregunta en el medio no borra lo que se estaba completando.
    if (!data.changed) return { reply: data.reply, state, session: ctx.session };
    let session = await findTodaySession();
    // Si la IA sumó un ejercicio pero lo dejó al final de la lista, pasa a ser el actual: es el que va a hacer.
    const added = session?.exercises.filter((e) => !e.sets.length && !ctx.session?.exercises.some((x) => x.id === e.id)) ?? [];
    // Sin que él diga cuántas series va a hacer, no se le inventa un "1 de 3".
    if (session && isOpenSession(session) && added.length === 1 && added[0].targetSets > 0 && added[0].exercise.modality !== "cardio" && !/\bseries?\b/i.test(lastText)) {
      await supabase.from("session_exercises").update({ target_sets: 0 }).eq("id", added[0].id);
      session = await loadSession(session.id);
    }
    if (session && ctx.session?.id === session.id && added.length === 1 && currentSessionExercise(session)?.id !== added[0].id) {
      session = (await activateExercise(session, added[0].exercise)).session;
    }
    const now = currentSessionExercise(session);
    // Si la IA fue la que puso el primer ejercicio, la entrada en calor se pregunta igual.
    const picked = session && now && now.exercise.id !== currentSessionExercise(ctx.session)?.exercise.id && shouldAskWarmup(session, now) && !/\?/.test(data.reply);
    return picked ? { reply: `${data.reply} ${WARMUP_QUESTION}`, state: { ...EMPTY_CHAT, asking: "warmup_confirm" }, session } : { reply: data.reply, state: EMPTY_CHAT, session };
  }
  // Si el LLM llegó a guardar algo antes de fallar, no repetimos la acción con las reglas.
  const detail = await (error as { context?: Response } | null)?.context?.json?.().catch(() => null);
  if (detail?.changed) return { reply: "Guardé el cambio, pero se me cortó la respuesta. ¿Seguimos?", state: EMPTY_CHAT, session: await findTodaySession() };
  const pain = mentionsPain(plainExercise(lastText));
  const answer = (pain ? null : await workoutTurn(lastText, state, ctx, true)) ?? await chatTurn(lastText, state, ctx);
  // Sin IA no se contesta cualquier cosa: se dice que no se pudo, y lo que estaba en curso sigue igual.
  if (!pain && isQuestion(lastText) && /^(No te entendí|Todavía no tenés rutina)/.test(answer.reply)) return { reply: "Ahora no puedo responderte eso porque se cortó la conexión con el coach. Igual podés seguir anotando tus series.", state, session: ctx.session };
  return answer;
}
