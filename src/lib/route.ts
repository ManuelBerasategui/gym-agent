import { distanceBetween } from "@/lib/cardio";
import type { CardioPoint } from "@/types/gym";

/** Salidas que se miden con mapa. */
export type RouteKind = "bike" | "run";
export const ROUTE_EXERCISE: Record<RouteKind, string> = { bike: "Bicicleta al aire libre", run: "Correr" };
export const routeKindOf = (exerciseName?: string): RouteKind | null =>
  exerciseName === ROUTE_EXERCISE.bike ? "bike" : exerciseName === ROUTE_EXERCISE.run ? "run" : null;

export type Fix = CardioPoint & { /** Margen de error que informa el celular, en metros. */ accuracy: number };
export type Ride = {
  kind: RouteKind;
  /** Desde dónde se abrió: al recargar vuelve al mismo lugar. */
  owner: "app" | "chat";
  startedAt: number;
  pausedMs: number;
  pausedAt: number | null;
  km: number;
  points: CardioPoint[];
  /** Hubo más de un minuto sin señal: la distancia puede quedar corta. */
  gap?: boolean;
  /** El próximo punto empieza un tramo nuevo: lo que se movió en pausa no suma. */
  cut?: boolean;
  /** Lecturas seguidas que no cierran con el último punto. */
  odd?: CardioPoint[];
};

/** Error máximo para tomar una lectura, en metros. */
export const MAX_ERROR = 35;
/** Velocidad máxima creíble, en km por segundo: 43 km/h corriendo, 90 km/h en bici. */
const TOP_SPEED: Record<RouteKind, number> = { run: 0.012, bike: 0.025 };
const MAX_POINTS = 2000;

export const newRide = (kind: RouteKind, owner: Ride["owner"], now: number): Ride => ({ kind, owner, startedAt: now, pausedMs: 0, pausedAt: null, km: 0, points: [] });

/** Suma una lectura del GPS. Devuelve el mismo objeto si la lectura no sirve. */
export function addFix(ride: Ride, fix: Fix): Ride {
  if (ride.pausedAt !== null || !(fix.accuracy <= MAX_ERROR) || !Number.isFinite(fix.latitude) || !Number.isFinite(fix.longitude)) return ride;
  const p: CardioPoint = { latitude: fix.latitude, longitude: fix.longitude, timestamp: fix.timestamp };
  const last = ride.points.at(-1);
  if (!last) return { ...ride, points: [p], cut: false };
  if (ride.cut) return { ...ride, points: trim([...ride.points, { ...p, cut: true }]), cut: false, odd: undefined };
  const seconds = (p.timestamp - last.timestamp) / 1000;
  if (seconds <= 0) return ride;
  const step = distanceBetween(last, p);
  // Parado, el GPS "baila" unos metros. Solo cuenta un paso más largo que su propio margen de error.
  if (step * 1000 < Math.max(8, Math.min(fix.accuracy, 25))) return ride.odd ? { ...ride, odd: undefined } : ride;
  if (step / seconds > TOP_SPEED[ride.kind]) {
    // Un salto imposible se ignora. Si tres lecturas seguidas coinciden, el equivocado era el punto anterior.
    const odd = [...(ride.odd ?? []), p];
    const agree = odd.length >= 3 && odd.slice(1).every((x, i) => distanceBetween(odd[i], x) / Math.max(1, (x.timestamp - odd[i].timestamp) / 1000) <= TOP_SPEED[ride.kind]);
    if (!agree) return { ...ride, odd: odd.slice(-3) };
    return { ...ride, points: trim([...ride.points, { ...p, cut: true }]), odd: undefined };
  }
  return { ...ride, km: ride.km + step, points: trim([...ride.points, p]), odd: undefined, gap: ride.gap || seconds > 60 };
}

/** En salidas muy largas se guarda un punto de cada dos. Los km ya están sumados aparte. */
function trim(points: CardioPoint[]) {
  return points.length <= MAX_POINTS ? points : points.filter((p, i) => i === 0 || i === points.length - 1 || p.cut || i % 2 === 0);
}

export const pause = (ride: Ride, now: number): Ride => ride.pausedAt === null ? { ...ride, pausedAt: now } : ride;
export const resume = (ride: Ride, now: number): Ride => ride.pausedAt === null ? ride
  : { ...ride, pausedMs: ride.pausedMs + Math.max(0, now - ride.pausedAt), pausedAt: null, cut: ride.points.length > 0 };

/** Tiempo en marcha, en segundos: no cuenta las pausas. */
export const rideSeconds = (ride: Ride, now: number) => Math.max(0, Math.floor(((ride.pausedAt ?? now) - ride.startedAt - ride.pausedMs) / 1000));
/** Velocidad media en km/h. Con menos de 30 m todavía no dice nada. */
export const averageSpeed = (km: number, seconds: number) => km >= 0.03 && seconds > 0 ? km / seconds * 3600 : null;
/** Ritmo en minutos por km: 5:30. */
export function pace(km: number, seconds: number) {
  if (km < 0.03 || seconds <= 0) return null;
  const s = Math.round(seconds / km);
  return s > 5999 ? null : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
/** Velocidad de ahora: lo recorrido en los últimos 20 segundos. */
export function currentSpeed(ride: Ride, now: number) {
  const recent = ride.points.filter((p) => now - p.timestamp <= 20000), start = recent.map((p) => Boolean(p.cut)).lastIndexOf(true);
  const run = start > 0 ? recent.slice(start) : recent;
  if (ride.pausedAt !== null || run.length < 2) return 0;
  const km = run.slice(1).reduce((n, p, i) => n + distanceBetween(run[i], p), 0);
  return km / Math.max(1, (now - run[0].timestamp) / 1000) * 3600;
}
/** Tramos para dibujar: se corta donde hubo pausa. */
export function segments(points: CardioPoint[]): CardioPoint[][] {
  const out: CardioPoint[][] = [];
  for (const p of points) if (!out.length || p.cut) out.push([p]); else out[out.length - 1].push(p);
  return out;
}

const KEY = "gym-agent-ride";
/** Si la app se cerró en el medio, la salida vuelve en pausa desde el último punto: el tiempo cerrada no cuenta. */
export function readRide(owner: Ride["owner"], now = Date.now()): Ride | null {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "null") as (Ride & { savedAt?: number }) | null;
    if (!saved || saved.owner !== owner || !Array.isArray(saved.points)) return null;
    const { savedAt, ...ride } = saved, seen = Math.max(savedAt ?? 0, ride.points.at(-1)?.timestamp ?? 0, ride.startedAt);
    return ride.pausedAt === null && now - seen > 60000 ? { ...ride, pausedAt: seen } : ride;
  } catch { return null; }
}
export function writeRide(ride: Ride | null): void {
  try { if (ride) globalThis.localStorage?.setItem(KEY, JSON.stringify({ ...ride, odd: undefined, savedAt: Date.now() })); else globalThis.localStorage?.removeItem(KEY); } catch { /* Sigue midiendo en memoria. */ }
}
