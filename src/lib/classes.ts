import { nowDate } from "@/lib/clock";
import { argDate, dayOf, shiftDate } from "@/lib/schedule-model";

/**
 * Clases de MUESTRA. Sedes, horarios, profes y cupos son inventados y las reservas quedan solo en este teléfono.
 * Para conectar el gimnasio real alcanza con cambiar este archivo: mySede, classesOn, myClasses, bookClass y cancelClass.
 */
export const SEDES = ["Village", "Abasto", "Lourdes", "Rioja", "Black"] as const;
export type Sede = (typeof SEDES)[number];
export const CLASS_TYPES = [
  { key: "musculacion", name: "Musculacion", color: "#00cfd1", capacity: 45 },
  { key: "funcional", name: "Funcional", color: "#ff69b4", capacity: 25 },
  { key: "boxing", name: "Fit Boxing", color: "#6a0dad", capacity: 20 },
] as const;
export type ClassKey = (typeof CLASS_TYPES)[number]["key"];
export type GymClass = { id: string; type: ClassKey; name: string; color: string; sede: Sede; date: string; time: string; startsAt: string; coach: string; booked: number; capacity: number; mine: boolean };

/** Con cuántos días de anticipación se puede reservar. */
export const BOOKING_DAYS = 30;
const MINUTE = 60000, LATE = 15 * MINUTE; // la clase sigue en la lista un rato después de empezar
const COACHES = ["Martín, López", "Carla, Benítez", "Diego, Suárez", "Lucía, Ferreyra", "Nicolás, Ríos", "Paula, Medina"];
const KEY = "gym-agent-classes-v1";

type Saved = { sede: Sede; ids: string[] };
let memory: Saved | null = null;
function load(): Saved {
  if (typeof window !== "undefined") {
    try {
      const saved = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as Saved | null;
      if (saved && SEDES.includes(saved.sede) && Array.isArray(saved.ids)) return saved;
    } catch { /* Dato dañado o sin permiso para guardar: arranca de cero. */ }
  }
  if (memory) return memory;
  const first = { sede: SEDES[Math.floor(Math.random() * SEDES.length)], ids: [] };
  save(first);
  return first;
}
function save(value: Saved) {
  memory = value;
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(KEY, JSON.stringify(value)); } catch { /* Queda en memoria hasta cerrar la app. */ }
}

/** Siempre el mismo número entre 0 y 1 para el mismo texto: los cupos no cambian al volver a entrar. */
function seeded(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

function timesOf(type: ClassKey, date: string): number[] {
  const day = dayOf(date);
  if (day === "sun") return [];
  const saturday = day === "sat";
  if (type === "musculacion") return Array.from({ length: saturday ? 8 : 18 }, (_, i) => 450 + i * 45); // 7:30 en adelante, cada 45 minutos
  if (type === "funcional") return saturday ? [600] : [540, 1140, 1200];
  return saturday ? [660] : [600, 1080, 1200];
}

function build(sede: Sede, date: string, type: ClassKey, minutes: number, ids: string[]): GymClass {
  const t = CLASS_TYPES.find((x) => x.key === type)!, time = clock(minutes), id = [sede, date, time, type].join("|"), mine = ids.includes(id);
  const evening = minutes >= 1050 && minutes < 1215, ahead = date === argDate() ? 1 : 0.45;
  const others = Math.min(t.capacity, Math.floor(t.capacity * ahead * (evening ? 0.35 + seeded(id) * 0.75 : seeded(id) * 0.6)));
  return { id, type, name: `${t.name} ${sede}`, color: t.color, sede, date, time, startsAt: `${date}T${time}:00-03:00`,
    coach: COACHES[Math.floor(seeded(`${sede}${type}${minutes < 840}`) * COACHES.length)], booked: mine ? Math.min(t.capacity, others + 1) : others, capacity: t.capacity, mine };
}

/** La sede del socio. En el gimnasio real la cargan con el primer pago; acá sale al azar y queda fija. */
export const mySede = (): Sede => load().sede;

export function classesOn(sede: Sede, date: string, now = nowDate()): GymClass[] {
  const { ids } = load();
  return CLASS_TYPES.flatMap((t) => timesOf(t.key, date).map((m) => build(sede, date, t.key, m, ids)))
    .filter((c) => Date.parse(c.startsAt) + LATE > now.getTime())
    .sort((a, b) => a.time.localeCompare(b.time)); // a igual hora queda el orden de CLASS_TYPES
}

function byId(id: string, ids: string[]): GymClass | null {
  const [sede, date, time, type] = id.split("|"), [h, m] = (time ?? "").split(":").map(Number);
  if (!SEDES.includes(sede as Sede) || !CLASS_TYPES.some((t) => t.key === type) || !timesOf(type as ClassKey, date).includes(h * 60 + m)) return null;
  return build(sede as Sede, date, type as ClassKey, h * 60 + m, ids);
}

/** Mis reservas, de la más próxima a la más lejana. */
export function myClasses(now = nowDate()): GymClass[] {
  const { ids } = load();
  return ids.map((id) => byId(id, ids)).filter((c): c is GymClass => c !== null && Date.parse(c.startsAt) + 60 * MINUTE > now.getTime())
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

export function bookClass(id: string, now = nowDate()): GymClass {
  const saved = load(), c = byId(id, saved.ids);
  if (!c || Date.parse(c.startsAt) + LATE <= now.getTime()) throw new Error("Esa clase ya no está disponible.");
  if (c.date > shiftDate(argDate(now), BOOKING_DAYS)) throw new Error(`Se puede reservar hasta ${BOOKING_DAYS} días antes.`);
  if (c.mine) throw new Error("Ya tenés reservada esa clase.");
  if (c.booked >= c.capacity) throw new Error("Esa clase está completa.");
  const same = myClasses(now).find((x) => x.startsAt === c.startsAt);
  if (same) throw new Error(`A esa hora ya tenés ${same.name}.`);
  save({ ...saved, ids: [...saved.ids, id] });
  return byId(id, load().ids)!;
}

export function cancelClass(id: string, now = nowDate()) {
  const saved = load(), c = byId(id, saved.ids);
  if (!c?.mine || Date.parse(c.startsAt) <= now.getTime()) throw new Error("Esa reserva ya no se puede cancelar.");
  save({ ...saved, ids: saved.ids.filter((x) => x !== id) });
}
