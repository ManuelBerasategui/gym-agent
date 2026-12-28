import type { Exercise, Session, SessionExercise } from "@/types/gym";

export const plainExercise = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** Incluye el presente coloquial de «recién termino» y las formas del dictado. */
export function reportsExercise(text: string): boolean {
  const t = plainExercise(text);
  return /\b(hice|termine|complete|acabe|meti|levante|llevo|corri|camine|pedalee|nade|ya fueron|acabo de hacer|acabo de terminar)\b/.test(t)
    || /\b(recien|ya)\s+(?:lo\s+)?(?:termino|hago|completo|acabo)\b/.test(t)
    || /\b(?:entre|entr[eé])\s+en\s+calor\b|\bentrada en calor\b|\bcalentamiento\b|\bserie de aproximacion\b/.test(t);
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j++) next.push(Math.min(next[j] + 1, row[j + 1] + 1, row[j] + (a[i] === b[j] ? 0 : 1)));
    row = next;
  }
  return row[b.length];
}

/** Busca en todo el catálogo. Si dos variantes empatan, deja que el coach pregunte. */
export function matchCatalog(text: string, catalog: Exercise[]): Exercise | null {
  const words = plainExercise(text).split(" ");
  const ranked = catalog.map((exercise) => {
    let score = 0;
    const name = plainExercise(exercise.name);
    const extra = name === "elevaciones laterales" ? ["vuelos laterales", "vuelo lateral", "elevacion lateral"]
      : name === "press banca" ? ["press plano", "banco plano", "press de banca"]
      : name === "sentadilla" ? ["squat", "sentadillas"]
      : name === "correr" ? ["corri", "trote", "running"] : [];
    for (const alias of [exercise.name, ...(exercise.aliases ?? []), ...extra]) {
      const parts = plainExercise(alias).split(" ");
      if (!parts[0]) continue;
      for (let i = 0; i <= words.length - parts.length; i++) {
        const errors = parts.map((part, j) => part === words[i + j] ? 0 : part.length >= 5 && distance(part, words[i + j]) <= (part.length >= 8 ? 2 : 1) ? 1 : 99);
        if (errors.some((e) => e === 99)) continue;
        const exact = errors.every((e) => e === 0);
        score = Math.max(score, parts.join("").length * 2 + (exact ? 10 : 0) + (alias === exercise.name ? 1 : 0));
      }
    }
    return { exercise, score };
  }).sort((a, b) => b.score - a.score);
  return ranked[0]?.score > 0 && ranked[0].score !== ranked[1]?.score ? ranked[0].exercise : null;
}

/** Los brazos no son un único grupo: distinguimos bíceps, tríceps y deltoides. */
export function primaryMuscle(e: Exercise): string {
  const s = plainExercise(`${e.swapGroup} ${e.name}`);
  if (/biceps|martillo/.test(s)) return "biceps";
  if (/triceps|frances|fondos/.test(s)) return "triceps";
  if (/hombro|delto|lateral|pajaros|face pull|arnold|militar/.test(s)) return "hombros";
  const group = plainExercise(e.muscleGroup);
  return /^(gluteos|cuadriceps|isquios|gemelos)$/.test(group) ? "piernas" : group;
}

function muscles(e: Exercise): Set<string> {
  const primary = primaryMuscle(e), s = plainExercise(`${e.swapGroup} ${e.name}`);
  const result = new Set([primary]);
  const add = (...names: string[]) => names.forEach((name) => result.add(name));
  if (primary === "espalda") {
    add("biceps", "hombros", "deltoides posterior");
    if (/jalon|dominada|vertical/.test(s)) add("dorsales");
    if (/remo|horizontal/.test(s)) add("romboides", "trapecio");
  }
  if (primary === "pecho") {
    add("pectorales");
    if (/press|fondo|flexion/.test(s)) add("triceps", "deltoides anterior", "hombros");
  }
  if (primary === "hombros") {
    if (/lateral/.test(s)) add("deltoides lateral");
    if (/frontal|press|militar|arnold/.test(s)) add("deltoides anterior");
    if (/pajaros|face pull|posterior/.test(s)) add("deltoides posterior");
    if (/press|militar|arnold/.test(s)) add("triceps");
  }
  if (/sentadilla|prensa|extension de cuadriceps/.test(s)) add("cuadriceps", "gluteos");
  if (/peso muerto|hip thrust|curl femoral/.test(s)) add("isquios", "gluteos");
  if (/gemelos|talones/.test(s)) add("gemelos");
  return result;
}

/** Elige un pendiente para reemplazar sin tocar series realizadas. Primero equilibra grupos. */
export function replacementFor(incoming: Exercise, exercises: SessionExercise[], protectedIds: ReadonlySet<string> = new Set()): SessionExercise | null {
  const counts = new Map<string, number>();
  for (const e of exercises) counts.set(primaryMuscle(e.exercise), (counts.get(primaryMuscle(e.exercise)) ?? 0) + 1);
  counts.set(primaryMuscle(incoming), (counts.get(primaryMuscle(incoming)) ?? 0) + 1);
  const target = muscles(incoming);
  return exercises.filter((e) => !e.stoppedEarly && !e.sets.length && !protectedIds.has(e.id) && e.exercise.id !== incoming.id).map((e) => ({
    e, count: counts.get(primaryMuscle(e.exercise)) ?? 0,
    overlap: [...muscles(e.exercise)].filter((m) => target.has(m)).length,
    samePattern: Number(e.exercise.swapGroup === incoming.swapGroup),
  })).sort((a, b) => b.samePattern - a.samePattern || b.count - a.count || b.overlap - a.overlap || b.e.position - a.e.position)[0]?.e ?? null;
}

/** La sesión coloca primero el ejercicio elegido por el usuario. */
export function currentSessionExercise(session: Session | null): SessionExercise | null {
  if (!session) return null;
  return [...session.exercises].sort((a, b) => a.position - b.position)
    .find((e) => !e.stoppedEarly && (e.targetSets === 0 || e.sets.length < e.targetSets)) ?? null;
}

export function hasPerformedCount(digits: string): boolean {
  return /\b\d+\s*series?\b|\b\d+\s*(?:x|por)\s*\d+\b/i.test(digits);
}

/** Diferencia las series hechas de las que quiere hacer. */
export function parsePerformed(digits: string): { sets: number; reps: number | null; weightKg: number | null } {
  const s = digits.toLowerCase().replace(/(\d),(\d)/g, "$1.$2");
  const both = s.match(/\b(\d+)\s*(?:series?\s*(?:de|x|por)?|x|por)\s*(\d+)\b/);
  const sets = both ? +both[1] : +(s.match(/\b(\d+)\s*series?\b/)?.[1] ?? 1);
  const reps = both ? +both[2] : s.match(/\b(\d+)\s*(?:repeticiones|repes|reps?|minutos?|mins?)\b/)?.[1];
  const weight = s.match(/\b(\d+(?:\.\d+)?)\s*(?:kg|kgs|kilos?)\b/)?.[1];
  return { sets: Math.max(1, Math.min(12, sets)), reps: reps ? Math.min(100, +reps) : null, weightKg: weight !== undefined ? +weight : null };
}
