import { plainExercise } from "@/lib/adaptive";
import { BOOKING_DAYS, bookClass, cancelClass, CLASS_TYPES, classesOn, myClasses, mySede, type ClassKey, type GymClass } from "@/lib/classes";
import { slotDay } from "@/lib/gyms";
import { argDate, dayOf, shiftDate, WEEK_DAYS } from "@/lib/schedule-model";
import { wordsToDigits } from "@/lib/voice";
import { EMPTY_CHAT } from "@/types/gym";
import type { ChatState } from "@/types/gym";
import type { ChatContext, ChatResult } from "@/lib/chat";

const DAY_WORDS = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];

/** "mañana a las 3 de la tarde" → fecha y hora. La hora sin aclarar se completa después, según el horario del gimnasio. */
export function parseWhen(text: string, today: string): { date: string | null; minutes: number | null; explicit: boolean } {
  const t = plainExercise(text), d = wordsToDigits(text);
  let date: string | null = null;
  if (/\bpasado manana\b/.test(t)) date = shiftDate(today, 2);
  else if (/\bmanana\b/.test(t.replace(/\b(?:de|por|a) la manana\b/g, ""))) date = shiftDate(today, 1);
  else if (/\b(hoy|esta tarde|esta noche|ahora)\b/.test(t)) date = today;
  else {
    const index = DAY_WORDS.findIndex((w) => new RegExp(`\\b${w}s?\\b`).test(t));
    if (index >= 0) { const from = WEEK_DAYS.indexOf(dayOf(today)); date = shiftDate(today, (index - from + 7) % 7 || 7); }
  }
  const m = d.match(/\b(?:a la?s?|tipo|para las?|desde las?)\s+(\d{1,2})(?:[:.](\d{1,2}))?(?:\s+y\s+(media|cuarto|\d{1,2}))?/) ?? d.match(/\b(\d{1,2})(?::(\d{2}))?\s*(?:hs?|horas)\b/) ?? d.match(/\b(\d{1,2})(?:[.:](\d{1,2}))?(?:\s+y\s+(media|cuarto|\d{1,2}))?\s+de la (?:manana|mañana|tarde|noche)\b/) ?? d.match(/^\s*(\d{1,2})(?::(\d{2}))?\s*(?:de la (?:manana|tarde|noche))?\s*$/) ?? d.match(/\b(\d{1,2}):(\d{2})\b/);
  if (!m) return { date, minutes: null, explicit: false };
  let hour = +m[1];
  // "3 y media" llega como 3.5 después de pasar las palabras a números.
  const extra = m[3] === "media" ? 30 : m[3] === "cuarto" ? 15 : m[3] ? +m[3] : m[2] ? (m[2] === "5" && !/:/.test(m[0]) ? 30 : +m[2]) : 0;
  const pm = /\bde la tarde\b|\bde la noche\b|\besta (?:tarde|noche)\b|\bpm\b/.test(t), am = /\b(?:de|por) la manana\b|\bam\b/.test(t);
  if (pm && hour < 12) hour += 12;
  if (hour > 23 || extra > 59) return { date, minutes: null, explicit: false };
  return { date, minutes: hour * 60 + extra, explicit: pm || am || hour > 12 };
}

const minutesOf = (c: GymClass) => { const [h, m] = c.time.split(":").map(Number); return h * 60 + m; };
/** Las clases de esa hora. "A las 7" puede ser de la mañana o de la tarde: gana la primera que exista. */
function atTime(classes: GymClass[], minutes: number, explicit: boolean): GymClass[] {
  for (const value of explicit || minutes >= 720 ? [minutes] : [minutes, minutes + 720]) { const hits = classes.filter((c) => minutesOf(c) === value); if (hits.length) return hits; }
  return [];
}
const typeOf = (t: string): ClassKey | undefined => /\bfuncional\b/.test(t) ? "funcional" : /\b(box\w*|boxeo)\b/.test(t) ? "boxing" : /\bmusculacion\b/.test(t) ? "musculacion" : undefined;

/** Reservas por chat: "quiero ir mañana a las 3 de la tarde", "cancelá mi clase", "¿qué turnos tengo?". */
export async function bookingTurn(text: string, state: ChatState, ctx: ChatContext): Promise<ChatResult | null> {
  const t = plainExercise(text), today = argDate();
  const say = (reply: string, next: ChatState = EMPTY_CHAT): ChatResult => ({ reply, state: next, session: ctx.session });
  const about = /\b(turnos?|reservas?|reservame|reservar|reserve|lugar|clases?)\b/.test(t);
  const when = parseWhen(text, today), answering = state.asking === "booking_time", named = typeOf(t);
  if (/\bmaquina\b/.test(t)) return null;
  const list = about && /\b(que|cuales|cuando|tengo|mis)\b/.test(t) && !/\b(quiero|reservame|reservar|cancel\w*|hay)\b/.test(t);
  const cancel = about && /\b(cancela\w*|cancelar|anula\w*|borra\w*|saca\w*)\b/.test(t);
  const going = /\b(quiero ir|voy a ir|puedo ir|quisiera ir|voy manana|voy hoy|anotame|agendame)\b/.test(t) && (when.minutes !== null || when.date !== null) && !/\brutina\b/.test(t);
  if (!list && !cancel && !going && !(about && !/\?/.test(text)) && !(about && when.date) && !(answering && (when.minutes !== null || when.date !== null || named))) return null;

  const mine = myClasses(), sede = mySede();
  const label = (c: GymClass) => `${slotDay(c.startsAt)} a las ${c.time}`;
  const ask = (reply: string, patch: Partial<ChatState> = {}) => say(reply, { ...EMPTY_CHAT, asking: "booking_time", ...patch });
  if (list) return mine.length ? say(`Tenés reservado ${mine.map((c) => `${c.name} ${label(c)}`).join(", ")}.`) : ask("No tenés clases reservadas. ¿Para cuándo querés una?");
  if (cancel) {
    const options = mine.filter((c) => (!when.date || c.date === when.date) && (!named || c.type === named) && (when.minutes === null || [when.minutes, when.minutes + 720].includes(minutesOf(c))));
    if (!options.length) return say("No encontré esa reserva.");
    if (options.length > 1) return say(`¿Cuál cancelo: ${new Intl.ListFormat("es", { type: "disjunction" }).format(options.map(label))}? Decime el día y la hora, por ejemplo: "cancelá la clase, ${label(options[0])}".`);
    try { cancelClass(options[0].id); } catch (e) { return say((e as Error).message); }
    return say(`Listo, cancelé ${options[0].name}, ${label(options[0])}.`);
  }
  const type = named ?? (answering ? state.bookingType : undefined), date = when.date ?? (answering ? state.bookingDate : undefined);
  const minutes = when.minutes ?? (answering ? state.bookingTime ?? null : null), explicit = when.minutes === null || when.explicit;
  if (!date) return ask("¿Qué día y a qué hora querés ir?", { bookingType: type, bookingTime: minutes ?? undefined });
  if (date > shiftDate(today, BOOKING_DAYS)) return ask(`Se puede reservar hasta ${BOOKING_DAYS} días antes. ¿Qué otro día te sirve?`, { bookingType: type });
  const all = classesOn(sede, date), day = slotDay(`${date}T12:00:00-03:00`);
  if (!all.length) return ask(`No hay clases ${day}. ¿Qué otro día te sirve?`, { bookingType: type });
  // Sin aclarar cuál, "ir al gimnasio" es musculación.
  const wanted = all.filter((c) => c.type === (type ?? "musculacion")), open = wanted.filter((c) => c.booked < c.capacity && !c.mine);
  const typeName = CLASS_TYPES.find((x) => x.key === (type ?? "musculacion"))!.name;
  if (minutes === null) return ask(open.length ? `¿A qué hora ${day}? Hay ${typeName} ${open.length > 4 ? `de ${open[0].time} a ${open.at(-1)!.time}` : `a las ${open.map((c) => c.time).join(", ")}`}.` : `No quedan lugares en ${typeName} ${day}. ¿Probamos otro día?`, { bookingDate: date, bookingType: type ?? "musculacion" });
  let hits = atTime(wanted, minutes, explicit);
  if (!hits.length && !type) hits = atTime(all, minutes, explicit);
  if (hits.length > 1) return ask(`A las ${hits[0].time} hay ${hits.map((c) => CLASS_TYPES.find((x) => x.key === c.type)!.name).join(" y ")}. ¿Cuál reservo?`, { bookingDate: date, bookingTime: minutesOf(hits[0]) });
  const hit = hits[0];
  if (hit?.mine) return say(`Ya tenés reservado ${hit.name} ${label(hit)}.`);
  if (!hit || hit.booked >= hit.capacity) {
    const target = explicit || minutes >= 720 ? minutes : minutes + (minutes < 420 ? 720 : 0);
    const close = [...open].sort((a, b) => Math.abs(minutesOf(a) - target) - Math.abs(minutesOf(b) - target)).slice(0, 2).sort((a, b) => a.time.localeCompare(b.time));
    return ask(`A esa hora ${hit ? "está completo" : `no hay ${type ? typeName : "clases"}`}.${close.length ? ` ¿Te sirve ${close.map((c) => c.time).join(" o ")}?` : " ¿Probamos otro día?"}`, { bookingDate: date, bookingType: type });
  }
  try { bookClass(hit.id); } catch (e) { return say((e as Error).message); }
  return say(`Listo, te reservé ${hit.name} ${label(hit)}.`);
}
