// Cuándo conviene subir el peso, las repeticiones o el cardio, según lo que ya hizo. Cálculo puro, sin red.
// Lo usan la app y el aviso diario: supabase/functions/_shared/progression.ts es una copia exacta de este archivo (una prueba lo controla).
// El criterio, sus fuentes y qué parte es decisión nuestra están en docs/CRITERIO-PROGRESION.md.

export type WorkSet = { reps: number; weightKg: number; feel?: string | null; seconds?: number | null; km?: number | null };
/** Lo hecho un día en un ejercicio, sin entradas en calor ni series con datos supuestos. */
export type WorkDay = { date: string; sets: WorkSet[] };
export type ProgressionInput = { exerciseId: string; name: string; modality?: string | null; equipment?: string | null; /** Lo planeado hoy. */ sets: number; reps: number; days: WorkDay[] };
export type Progression = {
  exerciseId: string; name: string; kind: "weight" | "reps" | "cardio";
  /** En cuántas de las series de hoy. */
  setsWith: number; ofSets: number;
  /** Peso de siempre y el nuevo. En repeticiones, los dos números son repeticiones (o segundos). En cardio, minutos. */
  from: number; to: number; reps: number;
  /** Sesiones que lleva listo para subir, de más. Con pocas por día, va primero el que más esperó. */
  waited: number;
  /** Es la continuación de una subida que ya empezó: no se ofrece como novedad, se aplica. */
  step?: boolean;
  message: string; reason: string;
};

/** Sesiones seguidas con el mismo peso y las repeticiones cumplidas antes de proponer subir. */
export const STEADY_DAYS = 3;
/** Sin llegar al objetivo en todas las series, pero siempre cerca (8 a 10 buscando 10), hace falta una más. */
export const ALMOST_DAYS = 4;
/** Cuántas salidas se comparan en cardio. */
export const CARDIO_DAYS = 5;
/** Mejoras por día, sumando todo. Más que esto deja de ser un consejo. */
export const MAX_PER_DAY = 2;
/** Días de silencio después de proponer algo, y cuánto se espera para repetir lo mismo si no lo tomó. */
export const QUIET_DAYS = 3;
export const REPEAT_DAYS = 14;

const num = (n: number) => String(Math.round(n * 100) / 100).replace(".", ",");
const daysBetween = (a: string, b: string) => Math.round(Math.abs(Date.parse(a) - Date.parse(b)) / 864e5);
const STEPS: Record<string, number[]> = { barbell: [2.5, 5, 10], dumbbell: [1, 2, 2.5], machine: [1, 2.5, 5, 10], cable: [1, 2.5, 5], free_weight: [1, 2.5, 5] };

/** El salto más grande que no pase del 10 %, o el más chico que exista en ese equipo. */
export function weightJump(weightKg: number, equipment?: string | null): number {
  const steps = STEPS[equipment ?? ""] ?? STEPS.free_weight;
  return [...steps].reverse().find((s) => s <= weightKg * 0.1 + 1e-9) ?? steps[0];
}

type Day = { date: string; weight: number; reps: number[]; low: number; top: number; topReps: number[]; pyramid: boolean; hard: boolean; count: number };
/** El peso de trabajo es el que más series se llevó; si empatan, el más alto. */
function readDay(d: WorkDay): Day {
  const by = new Map<number, number[]>();
  for (const s of d.sets) by.set(s.weightKg, [...(by.get(s.weightKg) ?? []), s.reps]);
  const top = Math.max(...by.keys());
  const pyramid = by.size >= 3;
  const weight = pyramid ? top : [...by].sort((a, b) => b[1].length - a[1].length || b[0] - a[0])[0][0];
  return { date: d.date, weight, reps: by.get(weight)!, low: Math.min(...by.keys()), top, topReps: by.get(top)!, pyramid, hard: d.sets.some((s) => s.feel === "hard"), count: d.sets.length };
}

/** Peso con el que viene trabajando. null si nunca lo hizo. */
export function workingWeight(days: WorkDay[]): number | null {
  const last = [...days].filter((d) => d.sets.length).sort((a, b) => b.date.localeCompare(a.date))[0];
  return last ? readDay(last).weight : null;
}

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const range = (reps: number[]) => { const lo = Math.min(...reps), hi = Math.max(...reps); return lo === hi ? `${lo}` : `${lo} a ${hi}`; };
const which = (n: number, of: number) => n >= of ? of === 1 ? "la serie" : `las ${of} series` : n === 1 ? `una de las ${of} series` : `${n} de las ${of} series`;
const clock = (min: number) => { const h = Math.floor(min / 60), m = Math.round(min % 60); return !h ? `${m} ${m === 1 ? "minuto" : "minutos"}` : `${h} ${h === 1 ? "hora" : "horas"}${m ? ` y ${m} minutos` : ""}`; };

/** Cardio: la misma distancia de siempre, un poco más rápido que el promedio de las últimas cinco. Nunca pide más kilómetros. */
function cardioFor(p: ProgressionInput): Progression | null {
  const days = p.days.map((d) => ({ date: d.date, hard: d.sets.some((s) => s.feel === "hard"), km: d.sets.reduce((n, s) => n + (s.km ?? 0), 0), min: d.sets.reduce((n, s) => n + (s.seconds ?? s.reps * 60), 0) / 60 }))
    .filter((d) => d.min > 0).sort((a, b) => b.date.localeCompare(a.date));
  const five = days.slice(0, CARDIO_DAYS);
  if (five.length < CARDIO_DAYS || five[0].hard || daysBetween(five[0].date, five.at(-1)!.date) > 70) return null;
  const avg = (pick: (d: typeof five[number]) => number) => five.reduce((n, d) => n + pick(d), 0) / five.length;
  const base = { exerciseId: p.exerciseId, name: p.name, kind: "cardio" as const, setsWith: 1, ofSets: 1, /* Ya exige cinco sesiones, dos más que las pesas. */ waited: days.length - STEADY_DAYS };
  const bike = /bici/i.test(p.name), how = /^correr/i.test(p.name) ? "Corriendo" : bike ? /fija/i.test(p.name) ? "En la bici fija" : "En la bici" : `En ${p.name}`;
  if (five.every((d) => d.km >= 0.5)) {
    const raw = avg((d) => d.km), km = Math.max(0.5, bike ? Math.round(raw) : Math.round(raw * 2) / 2);
    const usual = km * avg((d) => d.min / d.km), faster = Math.max(1, Math.round(usual * 0.03)), to = Math.max(1, Math.round(usual) - faster);
    return { ...base, from: Math.round(usual), to, reps: to,
      message: `${how}, tratá de hacer ${num(km)} km en ${clock(to)}: ${clock(Math.round(usual) - to)} menos que tu promedio.`,
      reason: `En tus últimas ${CARDIO_DAYS} sesiones, ${num(km)} km te llevaron unos ${clock(Math.round(usual))}.` };
  }
  // Sin distancia anotada solo se puede comparar el tiempo.
  const usual = Math.round(avg((d) => d.min)), to = Math.min(usual + Math.max(1, Math.round(usual * 0.05)), Math.round(Math.max(...five.map((d) => d.min)) * 1.1));
  if (to <= usual) return null;
  return { ...base, from: usual, to, reps: to, message: `${how}, llegá a ${clock(to)}, al mismo ritmo de siempre.`, reason: `En tus últimas ${CARDIO_DAYS} sesiones promediaste ${clock(usual)}.` };
}

/** Qué proponer hoy en un ejercicio. null = seguir igual (o todavía no hay historial suficiente). */
export function progressionFor(p: ProgressionInput): Progression | null {
  if (p.modality === "cardio") return cardioFor(p);
  if (/asistid/i.test(p.name)) return null;
  const days = p.days.filter((d) => d.sets.length).sort((a, b) => b.date.localeCompare(a.date)).map(readDay);
  const last = days[0];
  if (!last || days.length < 2 || last.hard) return null;
  const ofSets = Math.max(1, p.sets || last.count), goal = Math.max(1, p.reps);
  const base = { exerciseId: p.exerciseId, name: p.name, ofSets };

  // Con el propio cuerpo (o aguantando) se progresa en repeticiones, no en kilos.
  if (last.weight === 0) {
    const timed = /\b(plancha|plank|isometric|hollow|colgad|colgarse)/i.test(plain(p.name));
    // El piso es la serie más floja: si hace tres veces que todas llegan ahí, ya le queda cómodo.
    const three = days.slice(0, STEADY_DAYS), floor = Math.min(...last.reps);
    if (three.length < STEADY_DAYS || floor < goal || !three.every((d) => d.weight === 0 && !d.hard && Math.min(...d.reps) >= goal)) return null;
    const streak = days.findIndex((d) => d.weight !== 0 || d.hard || Math.min(...d.reps) < goal), waited = (streak < 0 ? days.length : streak) - STEADY_DAYS;
    // Lo mejor de esas tres sesiones: primero que le salga en todas las series, después una más.
    const from = Math.max(...three.flatMap((d) => d.reps)), got = Math.max(...three.map((d) => d.reps.filter((n) => n >= from).length));
    const complete = got >= ofSets, add = timed ? 5 : from >= 15 ? 2 : 1, unit = timed ? "segundos" : "repeticiones";
    const to = complete ? from + add : from, setsWith = complete ? 1 : Math.min(ofSets, got + 1);
    return { ...base, kind: "reps", setsWith, from: complete ? from : floor, to, reps: to, waited,
      message: `En ${p.name}, llegá a ${to} ${unit} en ${which(setsWith, ofSets)}.`, reason: `En las últimas ${STEADY_DAYS} sesiones cumpliste todas las series: ${range(three.flatMap((d) => d.reps))} ${unit}.` };
  }

  // Ya empezó a subir (una o dos series con más peso): lo que sigue es completar ese mismo paso, no uno nuevo.
  const step = !last.pyramid && last.top > last.weight ? { from: last.weight, to: last.top, reps: last.topReps }
    : !last.pyramid && last.low < last.weight && last.reps.length < ofSets ? { from: last.low, to: last.weight, reps: last.reps } : null;
  if (step) {
    const ok = step.reps.every((r) => r >= Math.max(5, goal - 2)), setsWith = Math.min(ofSets, step.reps.length + 1);
    // Si no le salió, se queda como está: no se insiste ni se suma.
    if (!ok) return null;
    return { ...base, kind: "weight", setsWith, from: step.from, to: step.to, reps: goal, waited: 0, step: true,
      message: `En ${p.name}, hacé ${which(setsWith, ofSets)} con ${num(step.to)} kg${setsWith < ofSets ? ` y el resto con ${num(step.from)}` : ""}.`,
      reason: `La última vez hiciste ${range(step.reps)} repeticiones con ${num(step.to)} kg.` };
  }

  const same: Day[] = [];
  for (const d of days) { if (d.weight !== last.weight) break; same.push(d); }
  const steady = (n: number, min: number) => same.length >= n && same.slice(0, n).every((d) => !d.hard && Math.min(...d.reps) >= min);
  const used = steady(STEADY_DAYS, goal) ? STEADY_DAYS : steady(ALMOST_DAYS, Math.max(6, goal - 2)) ? ALMOST_DAYS : 0;
  if (!used) {
    // Cuatro veces igual y sin llegar ni acercarse: primero las repeticiones, después los kilos.
    const best = Math.max(...last.reps), four = same.slice(0, ALMOST_DAYS);
    if (four.length < ALMOST_DAYS || best >= goal || four.some((d) => d.hard || Math.max(...d.reps) !== best)) return null;
    return { ...base, kind: "reps", setsWith: 1, from: best, to: best + 1, reps: best + 1, waited: same.length - ALMOST_DAYS,
      message: `En ${p.name}, seguí con ${num(last.weight)} kg y buscá ${best + 1} repeticiones en una serie.`, reason: `Llevás ${same.length} sesiones en ${best}. Primero las repeticiones, después los kilos.` };
  }
  const jump = weightJump(last.weight, p.equipment), to = last.weight + jump;
  return { ...base, kind: "weight", setsWith: 1, from: last.weight, to, reps: goal, waited: same.length - used,
    message: `En ${p.name}, hacé ${which(1, ofSets)} con ${num(to)} kg: ${num(jump)} más de lo que venís haciendo.`,
    reason: `Llevás ${same.length} sesiones seguidas con ${num(last.weight)} kg, con ${range(same.slice(0, used).flatMap((d) => d.reps))} repeticiones.` };
}

/** Cuándo se ofreció cada cosa por última vez (AAAA-MM-DD). */
export type Shown = Record<string, string>;
/** Las novedades del día: pocas, espaciadas y sin insistir. Lo que ya se ofreció hoy se mantiene todo el día. */
export function pickForDay<T extends { exerciseId: string; waited: number; step?: boolean }>(list: T[], shown: Shown, today: string): T[] {
  const fresh = list.filter((p) => !p.step), past = Object.entries(shown).filter(([, date]) => date <= today);
  const now = fresh.filter((p) => shown[p.exerciseId] === today);
  if (past.some(([, date]) => date === today)) return now.slice(0, MAX_PER_DAY);
  const last = past.map(([, date]) => date).sort().at(-1), since = last ? daysBetween(last, today) : QUIET_DAYS, quiet = since < QUIET_DAYS;
  // Nunca dos días seguidos.
  if (since < 2) return [];
  return fresh.map((p, i) => ({ p, i }))
    .filter(({ p }) => { const before = shown[p.exerciseId]; return !before || before > today || daysBetween(before, today) >= REPEAT_DAYS; })
    // En los días de silencio solo pasa lo que ya viene esperando hace rato.
    .filter(({ p }) => !quiet || p.waited >= 2)
    .sort((a, b) => b.p.waited - a.p.waited || a.i - b.i).slice(0, MAX_PER_DAY).map(({ p }) => p);
}

/** En qué número de serie va lo nuevo: la primera queda con el peso de siempre, así el cuerpo llega preparado. */
export function isRaisedSet(p: Pick<Progression, "setsWith" | "ofSets">, setNumber: number): boolean {
  if (setNumber > p.ofSets) return false;
  return p.setsWith >= p.ofSets || (setNumber >= 2 && setNumber <= p.setsWith + 1);
}
