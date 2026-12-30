import { plainExercise } from "@/lib/adaptive";
import { bookSlot, cancelReservation, getGymHome, getSlots, slotDay, slotTime, type Slot } from "@/lib/gyms";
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

const minutesOf = (iso: string) => { const [h, m] = slotTime(iso).split(":").map(Number); return h * 60 + m; };
function nearest(slots: Slot[], minutes: number, explicit: boolean): Slot | null {
  const options = explicit || minutes >= 720 ? [minutes] : [minutes, minutes + 720];
  for (const value of options) { const hit = slots.find((s) => minutesOf(s.startsAt) === value); if (hit) return hit; }
  return null;
}

/** Reservas por chat: "quiero ir mañana a las 3 de la tarde", "cancelá mi turno", "¿qué turnos tengo?". */
export async function bookingTurn(text: string, state: ChatState, ctx: ChatContext): Promise<ChatResult | null> {
  const t = plainExercise(text), today = argDate();
  const say = (reply: string, next: ChatState = EMPTY_CHAT): ChatResult => ({ reply, state: next, session: ctx.session });
  const about = /\b(turnos?|reservas?|reservame|reservar|reserve|lugar)\b/.test(t);
  const when = parseWhen(text, today), answering = state.asking === "booking_time";
  if (/\bmaquina\b/.test(t)) return null;
  const list = about && /\b(que|cuales|cuando|tengo|mis)\b/.test(t) && !/\b(quiero|reservame|reservar|cancel\w*)\b/.test(t);
  const cancel = about && /\b(cancela\w*|cancelar|anula\w*|borra\w*|saca\w*)\b/.test(t);
  const going = /\b(quiero ir|voy a ir|puedo ir|quisiera ir|voy manana|voy hoy|anotame|agendame)\b/.test(t) && (when.minutes !== null || when.date !== null) && !/\brutina\b/.test(t);
  if (!list && !cancel && !going && !(about && !/\?/.test(text)) && !(about && when.date) && !(answering && (when.minutes !== null || when.date !== null))) return null;

  const home = await getGymHome();
  if (!home.available) return null;
  if (!home.gym) return say("Todavía no estás unido a tu gimnasio. Tocá “Unirme” en Inicio con el código que te dan en recepción y te reservo.");
  const { gym, next } = home;
  const label = (iso: string) => `${slotDay(iso)} a las ${slotTime(iso)}`;
  if (list) return say(next.length ? `Tenés reservado ${next.map((r) => label(r.startsAt)).join(", ")}.` : "No tenés turnos reservados. ¿Para cuándo querés uno?", next.length ? EMPTY_CHAT : { ...EMPTY_CHAT, asking: "booking_time" });
  if (cancel) {
    const options = next.filter((r) => (!when.date || argDate(new Date(r.startsAt)) === when.date) && (when.minutes === null || [when.minutes, when.minutes + 720].includes(minutesOf(r.startsAt))));
    if (!options.length) return say("No encontré esa reserva.");
    if (options.length > 1) return say(`¿Cuál cancelo: ${new Intl.ListFormat("es", { type: "disjunction" }).format(options.map((r) => label(r.startsAt)))}? Decime el día y la hora, por ejemplo: "cancelá el turno de ${label(options[0].startsAt)}".`);
    await cancelReservation(options[0].id);
    return say(`Listo, cancelé el turno de ${label(options[0].startsAt)}.`);
  }
  const date = when.date ?? (answering ? state.bookingDate : null) ?? null;
  if (!date) return say("¿Qué día y a qué hora querés ir?", { ...EMPTY_CHAT, asking: "booking_time" });
  const slots = await getSlots(gym.id, date), open = slots.filter((s) => s.free > 0 && !s.mine);
  const day = slots[0] ? slotDay(slots[0].startsAt) : "ese día";
  if (!slots.length) return say(`${gym.name} no tiene horarios ${day}. ¿Qué otro día te sirve?`, { ...EMPTY_CHAT, asking: "booking_time" });
  if (when.minutes === null) return say(`¿A qué hora ${day}? Hay lugar de ${slotTime(open[0]?.startsAt ?? slots[0].startsAt)} a ${slotTime(open.at(-1)?.startsAt ?? slots.at(-1)!.startsAt)}.`, { ...EMPTY_CHAT, asking: "booking_time", bookingDate: date });
  const slot = nearest(slots, when.minutes, when.explicit);
  if (slot?.mine) return say(`Ya tenés reservado ${label(slot.startsAt)}.`);
  if (!slot || !slot.free) {
    const target = when.explicit || when.minutes >= 720 ? when.minutes : when.minutes + (when.minutes < 420 ? 720 : 0);
    const close = [...open].sort((a, b) => Math.abs(minutesOf(a.startsAt) - target) - Math.abs(minutesOf(b.startsAt) - target)).slice(0, 2).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    return say(`A esa hora ${slot ? "está completo" : "no hay turno"}.${close.length ? ` ¿Te sirve ${close.map((s) => slotTime(s.startsAt)).join(" o ")}?` : " ¿Probamos otro día?"}`, { ...EMPTY_CHAT, asking: "booking_time", bookingDate: date });
  }
  await bookSlot(gym.id, slot.startsAt);
  return say(`Listo, te reservé ${label(slot.startsAt)} en ${gym.name}.`);
}
