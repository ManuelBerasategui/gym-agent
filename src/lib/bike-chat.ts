import { supabase } from "@/lib/supabase";
import { ensureAuth, loadSession, finishSession } from "@/lib/gym";
import { resolvePerformed } from "@/lib/adaptive-session";
import { bikeVariant, cardioMetrics, durationLabel, isBike } from "@/lib/cardio";
import { plainExercise, reportsExercise } from "@/lib/adaptive";
import { EMPTY_CHAT } from "@/types/gym";
import type { BikeDraft, CardioPoint, ChatState, DailyBrief, Session } from "@/types/gym";
import type { ChatResult } from "@/lib/chat";
import { prepareBikeDay, saveBikeHabit } from "@/lib/activity-schedule";
import { DAY_NAMES, dayOf, argDate } from "@/lib/schedule-model";

type Context = { session: Session | null; brief: DailyBrief; trackedRoute?: CardioPoint[] };

export async function bikeTurn(text: string, state: ChatState, ctx: Context): Promise<ChatResult | null> {
  const t = plainExercise(text);
  if (state.asking === "bike_repeat" && state.bikeRepeat) {
    const answer = /^(si|sí|dale|de una|obvio|quiero|confirmo)$/.test(plainExercise(text));
    const no = /^(no|nop|ahora no|no se|no sé|cancelar)$/.test(plainExercise(text));
    if (!answer && !no) return { reply: "¿Querés que lo deje como actividad habitual? Respondé sí o no.", state, session: ctx.session };
    if (answer) {
      const saved = await saveBikeHabit(state.bikeRepeat.day, state.bikeRepeat.time, state.bikeRepeat.activity);
      if (!saved) {
        if (ctx.session) await finishSession(ctx.session.id);
        return { reply: "No encontré un día libre para mover esa rutina semanal. Dejé la bicicleta guardada solo para hoy.", state: EMPTY_CHAT, session: ctx.session, finished: Boolean(ctx.session) };
      }
      if (ctx.session) await finishSession(ctx.session.id);
      return { reply: "Listo, sumé la bici " + DAY_NAMES[state.bikeRepeat.day] + " a las " + state.bikeRepeat.time +
        " y moví esa rutina de gimnasio al siguiente día libre.", state: EMPTY_CHAT, session: ctx.session, finished: Boolean(ctx.session) };
    }
    if (ctx.session) await finishSession(ctx.session.id);
    return { reply: "Dale, queda registrada solo por hoy.", state: EMPTY_CHAT, session: ctx.session, finished: Boolean(ctx.session) };
  }
  const waiting = ["bike_variant", "cardio_duration", "cardio_distance", "cardio_tracking"].includes(state.asking ?? "");
  const starting = /\b(voy a hacer|voy a salir|salgo a|estoy haciendo|arranco|empiezo|ahora hago|voy con)\b/.test(t);
  if (!waiting && !(isBike(text) && (starting || reportsExercise(text)))) return null;
  // Una nueva actividad nombrada puede reemplazar una pregunta pendiente.
  if (waiting && !isBike(text) && reportsExercise(text) && !Object.keys(cardioMetrics(text)).length && !bikeVariant(text)) return null;
  const draft: BikeDraft = waiting && state.bikeDraft ? { ...state.bikeDraft } : { mode: starting ? "start" : "done" };
  Object.assign(draft, cardioMetrics(text));
  const bare = text.trim().replace(",", ".").match(/^(\d+(?:\.\d+)?)$/);
  if (bare && state.asking === "cardio_duration" && +bare[1] > 0 && +bare[1] <= 10080) draft.durationSeconds = Math.round(+bare[1] * 60);
  if (bare && state.asking === "cardio_distance" && +bare[1] > 0 && +bare[1] <= 10000) draft.distanceKm = +bare[1];
  const hadVariant = Boolean(draft.variant);
  const variant = bikeVariant(text);
  if (variant) draft.variant = variant;
  if (variant && !hadVariant) {
    const prepared = await prepareBikeDay(ctx.session, variant);
    ctx = { ...ctx, session: prepared.session };
  }
  if (draft.mode === "start" && !draft.startedAt) draft.startedAt = Date.now();
  const ask = (asking: ChatState["asking"], reply: string): ChatResult => ({
    reply, state: { ...EMPTY_CHAT, asking, bikeDraft: draft }, session: ctx.session,
  });
  if (!draft.variant) return ask("bike_variant", "¿Bicicleta al aire libre o fija?");
  if (draft.mode === "start" && !draft.durationSeconds && state.asking !== "cardio_tracking") {
    return ask("cardio_tracking", draft.variant === "outdoor" ? "Dale. Tocá “Abrir el mapa” y te voy marcando el recorrido, los km y la velocidad media." : "Dale, arranquemos. Ya está corriendo el cronómetro.");
  }
  if (ctx.trackedRoute?.length) draft.route = ctx.trackedRoute.slice(0, 2000);
  if (draft.durationSeconds === undefined) return ask("cardio_duration", "¿Cuánto tiempo hiciste de bicicleta?");
  if (draft.distanceKm === undefined && !/^(no se|no se la|no la se|sin distancia|saltear|saltar|no tengo|no la medi|no medi|omitir)\b/.test(t)) {
    return ask("cardio_distance", "¿Qué distancia hiciste? Decime los km o escribí “no sé”.");
  }
  const name = draft.variant === "fixed" ? "Bicicleta fija" : "Bicicleta al aire libre";
  const resolved = await resolvePerformed(name, ctx.session, ctx.brief.templateKey);
  if (!resolved) throw new Error("No encontré la bicicleta en el catálogo.");
  const uid = await ensureAuth();
  const { error } = await supabase.from("sets").insert({
    user_id: uid, session_exercise_id: resolved.exercise.id, set_number: resolved.exercise.sets.length + 1,
    reps: Math.max(1, Math.round(draft.durationSeconds / 60)), weight_kg: 0,
    duration_seconds: draft.durationSeconds, distance_km: draft.distanceKm ?? null,
    route: draft.route?.length ? draft.route : null,
  });
  if (error) throw new Error(error.message);
  const session = await loadSession(resolved.session.id);
  if (resolved.session.title === "Entrenamiento libre") {
    await supabase.from("sessions").update({ title: name }).eq("id", session.id);
  }
  const distance = draft.distanceKm === undefined ? "" : ", " + String(draft.distanceKm).replace(".", ",") + " km";
  const remainingGym = session.exercises.some(e => e.id !== resolved.exercise.id && (e.sets.length || (!e.stoppedEarly && e.sets.length < e.targetSets)));
  const startedAt = draft.startedAt ?? Date.now() - draft.durationSeconds * 1000;
  const when = new Date(startedAt).toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const day = dayOf(argDate());
  const repeatActivity = draft.variant === "outdoor" ? "bike_outdoor" : "bike_fixed";
  if (!remainingGym) {
    return { reply: "Anoté " + name.toLowerCase() + ": " + durationLabel(draft.durationSeconds) + distance +
    (draft.variant === "outdoor" ? ". ¿Vas a salir en bici todos los " : ". ¿Vas a hacer bici fija todos los ") + DAY_NAMES[day] + " a las " + when + "?",
    state: { ...EMPTY_CHAT, asking: "bike_repeat", bikeRepeat: { day, time: when, activity: repeatActivity } }, session };
  }
  return { reply: "Anoté " + name.toLowerCase() + ": " + durationLabel(draft.durationSeconds) + distance + ". Seguimos cuando quieras.", state: EMPTY_CHAT, session };
}
