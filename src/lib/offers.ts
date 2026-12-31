// Ofertas para socios que dejaron de venir. Viajan como mensaje del gimnasio: les llega al celular y queda en la app hasta que lo leen.
import type { MemberRow } from "@/lib/member-alerts";

export type SentMessage = { id: string; userId: string; name: string; body: string; sentAt: string; read: boolean };
export type Outcome = { kind: "back" | "booked" | "waiting" | "gone"; label: string };

export const DISCOUNTS = [10, 20, 30, 50];
export const VALID_DAYS = [7, 15, 30];
/** A quien ya le escribieron hace poco no se lo marca solo: insistir cansa. */
export const REST_DAYS = 30;
const DAY = 86400000;

const shift = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const short = (date: string) => `${Number(date.slice(8))}/${Number(date.slice(5, 7))}`;

export function offerText(name: string, gymName: string, percent: number, validDays: number, today: string): string {
  const first = name === "Sin nombre" ? "Hola" : name.split(" ")[0];
  return `${first}, te extrañamos en ${gymName}. Si volvés antes del ${short(shift(today, validDays))}, tenés ${percent}% de descuento en la próxima cuota. Mostrá este mensaje en recepción.`;
}
export const recentlyContacted = (m: MemberRow, now = Date.now()) => Boolean(m.lastMessageAt) && now - Date.parse(m.lastMessageAt!) < REST_DAYS * DAY;
export const discountIn = (body: string) => Number(body.match(/(\d+)% de descuento/)?.[1]) || null;

/** Qué pasó después de escribirle. Cuenta desde el día siguiente al mensaje. */
export function outcome(message: Pick<SentMessage, "sentAt" | "read">, member: MemberRow | undefined, sentOn: string, today: string): Outcome {
  if (member?.lastVisit && member.lastVisit > sentOn) return { kind: "back", label: "Volvió" };
  if (member?.nextVisit) return { kind: "booked", label: "Reservó" };
  if (today > shift(sentOn, REST_DAYS)) return { kind: "gone", label: "No volvió" };
  return { kind: "waiting", label: message.read ? "Lo leyó" : "Sin leer" };
}
