// Cuándo conviene subir el peso o las repeticiones, según lo que ya hizo. Cálculo puro, sin red.
// Lo usan la app y el aviso diario: supabase/functions/_shared/progression.ts es una copia exacta de este archivo (una prueba lo controla).
// Base: American College of Sports Medicine, Progression Models in Resistance Training (2009, PMID 19204579):
// subir entre 2 y 10 % cuando se superan por una o dos las repeticiones buscadas. Acá se prueba primero en una sola serie.

export type WorkSet = { reps: number; weightKg: number; feel?: string | null };
/** Lo hecho un día en un ejercicio, sin entradas en calor ni series con datos supuestos. */
export type WorkDay = { date: string; sets: WorkSet[] };
export type ProgressionInput = { exerciseId: string; name: string; modality?: string | null; equipment?: string | null; /** Lo planeado hoy. */ sets: number; reps: number; days: WorkDay[] };
export type Progression = {
  exerciseId: string; name: string; kind: "weight" | "reps";
  /** En cuántas de las series de hoy. */
  setsWith: number; ofSets: number;
  /** Peso de siempre y el nuevo. En repeticiones, los dos números son repeticiones (o segundos). */
  from: number; to: number; reps: number;
  message: string; reason: string;
};

const num = (n: number) => String(Math.round(n * 100) / 100).replace(".", ",");
const daysBetween = (a: string, b: string) => Math.round(Math.abs(Date.parse(a) - Date.parse(b)) / 864e5);
const STEPS: Record<string, number[]> = { barbell: [2.5, 5, 10], dumbbell: [1, 2, 2.5], machine: [1, 2.5, 5, 10], cable: [1, 2.5, 5], free_weight: [1, 2.5, 5] };

/** El salto más grande que no pase del 12,5 % (va en una sola serie), o el más chico que exista en ese equipo. */
export function weightJump(weightKg: number, equipment?: string | null): number {
  const steps = STEPS[equipment ?? ""] ?? STEPS.free_weight;
  return [...steps].reverse().find((s) => s <= weightKg * 0.125 + 1e-9) ?? steps[0];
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

function since(first: string, last: string): string {
  const days = daysBetween(first, last), weeks = Math.round(days / 7);
  return days >= 60 ? `Hace ${Math.round(days / 30)} meses` : weeks >= 2 ? `Hace ${weeks} semanas` : "Las últimas veces";
}
const range = (reps: number[]) => { const lo = Math.min(...reps), hi = Math.max(...reps); return lo === hi ? `${lo}` : `${lo} a ${hi}`; };
const which = (n: number, of: number) => n >= of ? of === 1 ? "la serie" : `las ${of} series` : n === 1 ? `una de las ${of} series` : `${n} de las ${of} series`;

/** Qué proponer hoy en un ejercicio. null = seguir igual (o todavía no hay historial suficiente). */
export function progressionFor(p: ProgressionInput): Progression | null {
  if (p.modality === "cardio" || /asistid/i.test(p.name)) return null;
  const days = p.days.filter((d) => d.sets.length).sort((a, b) => b.date.localeCompare(a.date)).map(readDay);
  const last = days[0];
  if (!last || days.length < 2 || last.hard) return null;
  const ofSets = Math.max(1, p.sets || last.count), goal = Math.max(1, p.reps);
  const base = { exerciseId: p.exerciseId, name: p.name, ofSets };

  // Con el propio cuerpo (o aguantando) se progresa en repeticiones, no en kilos.
  if (last.weight === 0) {
    const timed = /\b(plancha|plank|isometric|hollow|colgad|colgarse)/i.test(p.name.normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
    const two = days.slice(0, 2);
    if (!two.every((d) => d.weight === 0 && Math.min(...d.reps) >= goal)) return null;
    const from = Math.max(...last.reps), add = timed ? 5 : from >= 15 ? 2 : 1, unit = timed ? "segundos" : "repeticiones";
    return { ...base, kind: "reps", setsWith: 1, from, to: from + add, reps: from + add,
      message: `En ${p.name}, llegá a ${from + add} ${unit} en una de las ${ofSets} series.`, reason: `Las últimas dos veces cumpliste todas las series: ${range(last.reps)} ${unit}.` };
  }

  // Ya probó un peso mayor en alguna serie: si le salió, se suma otra serie con ese peso.
  if (!last.pyramid && last.top > last.weight) {
    const ok = last.topReps.every((r) => r >= Math.max(5, goal - 2));
    const setsWith = Math.min(ofSets, last.topReps.length + (ok ? 1 : 0));
    return { ...base, kind: "weight", setsWith, from: last.weight, to: last.top, reps: goal,
      message: `En ${p.name}, hacé ${which(setsWith, ofSets)} con ${num(last.top)} kg${setsWith < ofSets ? ` y el resto con ${num(last.weight)}` : ""}.`,
      reason: ok ? `La última vez hiciste ${range(last.topReps)} repeticiones con ${num(last.top)} kg.` : `La última vez llegaste a ${range(last.topReps)} con ${num(last.top)} kg. Repetilo antes de sumar otra.` };
  }
  const under = last.low;
  if (!last.pyramid && under < last.weight && last.reps.length < ofSets) {
    const ok = last.reps.every((r) => r >= Math.max(5, goal - 2)), setsWith = Math.min(ofSets, last.reps.length + (ok ? 1 : 0));
    return { ...base, kind: "weight", setsWith, from: under, to: last.weight, reps: goal,
      message: `En ${p.name}, hacé ${which(setsWith, ofSets)} con ${num(last.weight)} kg${setsWith < ofSets ? ` y el resto con ${num(under)}` : ""}.`,
      reason: `La última vez hiciste ${range(last.reps)} repeticiones con ${num(last.weight)} kg.` };
  }

  const same: Day[] = [];
  for (const d of days) { if (d.weight !== last.weight) break; same.push(d); }
  const reached = (d: Day) => Math.min(...d.reps) >= goal;
  const ready = same.length >= 2 && reached(same[0]) && reached(same[1]);
  // Hace rato que está en el mismo peso con buenas repeticiones, aunque no llegue siempre al objetivo.
  const settled = same.length >= 3 && daysBetween(same.at(-1)!.date, last.date) >= 14 && same.slice(0, 3).every((d) => Math.min(...d.reps) >= Math.max(6, goal - 2));
  const reps = same.slice(0, 3).flatMap((d) => d.reps);
  if (ready || settled) {
    const jump = weightJump(last.weight, p.equipment), to = last.weight + jump;
    return { ...base, kind: "weight", setsWith: 1, from: last.weight, to, reps: goal,
      message: `En ${p.name}, hacé ${which(1, ofSets)} con ${num(to)} kg: ${num(jump)} más de lo que venís haciendo.`,
      reason: `${since(same.at(-1)!.date, last.date)} que hacés ${num(last.weight)} kg con ${range(reps)} repeticiones.`.replace("Las últimas veces que hacés", "Las últimas veces hiciste") };
  }
  // Mismo peso y sin llegar: primero las repeticiones.
  if (same.length >= 3) {
    const best = Math.max(...last.reps);
    if (best < goal) return { ...base, kind: "reps", setsWith: 1, from: best, to: best + 1, reps: best + 1,
      message: `En ${p.name}, seguí con ${num(last.weight)} kg y buscá ${best + 1} repeticiones en una serie.`, reason: `Todavía no llegás a ${goal} con ese peso. Primero las repeticiones, después los kilos.` };
  }
  return null;
}

/** En qué número de serie va lo nuevo: la primera queda con el peso de siempre, así el cuerpo llega preparado. */
export function isRaisedSet(p: Pick<Progression, "setsWith" | "ofSets">, setNumber: number): boolean {
  if (setNumber > p.ofSets) return false;
  return p.setsWith >= p.ofSets || (setNumber >= 2 && setNumber <= p.setsWith + 1);
}
