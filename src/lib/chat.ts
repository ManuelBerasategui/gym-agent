import { supabase } from "@/lib/supabase";
import { loadSession, swapExercise, finishSession } from "@/lib/gym";
import { interpretVoice } from "@/lib/agent";
import { logVoiceEntry, matchExercise, wordsToDigits } from "@/lib/voice";
import type { AgentBoot, ChatMessage, ChatState, DailyBrief, Session, VoiceEntry } from "@/types/gym";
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
export type ChatResult = { reply: string; state: ChatState; session: Session | null; finished?: boolean };

/**
 * Un turno de chat. El agente registra, y si falta un dato (peso, reps, ejercicio) lo PREGUNTA.
 * Guardá `state` y pasalo en el siguiente turno; actualizá la UI con `session`.
 */
export async function chatTurn(userText: string, state: ChatState, ctx: ChatContext): Promise<ChatResult> {
  const { session, brief } = ctx;
  const t = userText.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (!session) return { reply: "Primero cargá la rutina de hoy y arrancamos.", state: EMPTY_CHAT, session };

  // 1) Estoy esperando un dato del usuario
  if (state.pending && state.asking) {
    const entry: VoiceEntry = { ...state.pending, missing: [...state.pending.missing] };
    const planned = session.exercises.find((e) => e.id === entry.sessionExerciseId);
    const wantsPlanned = /(lo mismo|lo planeado|el de siempre|el que toca|el sugerido)/.test(t);
    const n = wordsToDigits(userText).match(/\d+(?:\.\d+)?/);
    if (state.asking === "exercise") {
      const m = matchExercise(userText, session);
      if (!m) return { reply: "No encontré ese ejercicio en tu rutina de hoy. Decime el nombre, por ejemplo \"press banca\".", state, session };
      entry.sessionExerciseId = m.id; entry.exerciseName = m.name; entry.missing = entry.missing.filter((x) => x !== "exercise");
    } else if (state.asking === "weight") {
      const w = wantsPlanned && planned ? planned.targetWeightKg : n ? +n[0] : null;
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
  if (intent.type === "log") return finishEntry(intent.entry, session);
  return { reply: "No te entendí. Contame qué hiciste, por ejemplo: \"hice 3 series de press banca con 40 kilos\".", state: EMPTY_CHAT, session };
}

async function finishEntry(entry: VoiceEntry, session: Session): Promise<ChatResult> {
  const q = nextQuestion(entry);
  if (q) return { reply: q.text, state: { pending: entry, asking: q.asking }, session };
  const r = await logVoiceEntry(entry);
  const plural = entry.sets > 1 ? `${entry.sets} series` : "1 serie";
  return { reply: `Anotado: ${plural} de ${entry.exerciseName}, ${entry.reps} × ${kg(entry.weightKg!)} kg. ${r.message}`, state: EMPTY_CHAT, session: r.session };
}
