import type { Exercise, Session, SessionExercise } from "@/types/gym";

export const plainExercise = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** Incluye el presente coloquial de «recién termino» y las formas del dictado. */
export function reportsExercise(text: string): boolean {
  const t = plainExercise(text);
  return /\b(hice|termine|complete|acabe|meti|levante|llevo|corri|camine|pedalee|nade|trote|salte|reme|aguante|ya fueron|acabo de hacer|acabo de terminar)\b/.test(t)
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

type Ranked = { exercise: Exercise; score: number; phrase: string; ownName: boolean; start: number; length: number };

/** Cómo se nombran en el gimnasio, además de los alias del catálogo. */
const SPOKEN: Record<string, string[]> = {
  "elevaciones laterales": ["vuelos laterales", "vuelo lateral", "elevacion lateral", "laterales", "vuelos"],
  "press banca": ["press plano", "banco plano", "press de banca", "pecho plano", "banca"],
  "press militar": ["militar"], "sentadilla": ["squat", "sentadillas"], "correr": ["corri", "corriendo", "trote", "running", "corri en la cinta", "corri en cinta", "correr en la cinta", "correr en cinta", "trote en la cinta"],
  "caminata en cinta": ["cinta", "camine en la cinta", "camine en cinta", "caminar en la cinta", "caminata en la cinta", "caminadora"],
  "natacion": ["nade", "natacion"], "eliptica": ["eliptico"], "remo ergometro": ["ergometro", "reme"],
  "cuerda": ["salte la soga", "salte soga", "salte la cuerda", "saltar soga", "saltar la cuerda", "salto de soga", "minutos de soga", "de soga"],
  "extension de triceps con cuerda": ["triceps con cuerda", "triceps con soga", "triceps en polea con cuerda", "triceps en polea con soga"],
  "flexiones de brazos": ["flexion", "flexion de brazos", "lagartija"], "dominadas": ["dominada"], "plancha": ["planchas"],
  "crunch abdominal": ["abdominales", "abdominal", "crunches"], "mountain climbers": ["escalador"], "fondos en paralelas": ["paralelas"],
  "jalon al pecho": ["jalon"], "press inclinado con mancuernas": ["inclinado con mancuernas"],
  "press inclinado con barra": ["inclinado con barra"], "triceps en polea": ["triceps polea", "polea de triceps"],
  "curl de biceps": ["curl biceps"], "press frances": ["frances"], "hip thrust": ["hip trust"],
};

function rankCatalog(text: string, catalog: Exercise[]): Ranked[] {
  const words = plainExercise(text).split(" ");
  return catalog.map((exercise): Ranked => {
    let best: Ranked = { exercise, score: 0, phrase: "", ownName: false, start: 0, length: 0 };
    for (const alias of [exercise.name, ...(exercise.aliases ?? []), ...(SPOKEN[plainExercise(exercise.name)] ?? [])]) {
      const phrase = plainExercise(alias), parts = phrase.split(" ");
      if (!parts[0]) continue;
      for (let i = 0; i <= words.length - parts.length; i++) {
        const errors = parts.map((part, j) => part === words[i + j] ? 0 : part.length >= 5 && distance(part, words[i + j]) <= (part.length >= 8 ? 2 : 1) ? 1 : 99);
        if (errors.some((e) => e === 99)) continue;
        const score = parts.join("").length * 2 + (errors.every((e) => e === 0) ? 10 : 0) + (alias === exercise.name ? 1 : 0);
        if (score > best.score) best = { exercise, score, phrase, ownName: alias === exercise.name, start: i, length: parts.length };
      }
    }
    return best;
  }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score);
}

/** Busca en todo el catálogo. Si dos variantes empatan, deja que el coach pregunte. */
export function matchCatalog(text: string, catalog: Exercise[]): Exercise | null {
  const ranked = rankCatalog(text, catalog);
  return ranked[0] && ranked[0].score !== ranked[1]?.score ? ranked[0].exercise : null;
}

export type FoundExercise = { exercise: Exercise; /** Palabras de la frase que no son el nombre del ejercicio. */ rest: string[] };
const EQUIPMENT_WORDS = /\b(barra|mancuernas?|maquina|polea|cable|smith)\b/;
const VAGUE = new Set(["press", "barra", "mancuerna", "mancuernas", "maquina", "polea", "cable", "pecho", "agarre", "brazos", "piernas", "serie", "series", "ejercicio", "peso"]);

/** Reconoce el ejercicio nombrado. Ante una forma corta o ambigua prefiere el que ya está en la sesión de hoy. */
export function findExercise(text: string, catalog: Exercise[], session: Session | null): FoundExercise | null {
  const words = plainExercise(text).split(" ").filter(Boolean);
  const mine = session?.exercises.map((e) => e.exercise) ?? [];
  const ranked = rankCatalog(text, catalog);
  if (ranked.length) {
    const tied = ranked.filter((r) => r.score === ranked[0].score);
    let pick: Ranked | undefined = tied.find((r) => mine.some((m) => m.id === r.exercise.id)) ?? (tied.length === 1 ? tied[0] : undefined);
    if (!pick) return null;
    if (!pick.ownName && !EQUIPMENT_WORDS.test(plainExercise(text)) && !mine.some((m) => m.id === pick!.exercise.id)) {
      const same = mine.filter((m) => plainExercise(m.name).includes(pick!.phrase));
      if (same.length === 1) pick = { ...pick, exercise: same[0] };
    }
    return { exercise: pick.exercise, rest: words.filter((_, i) => i < pick!.start || i >= pick!.start + pick!.length) };
  }
  // "remo", "femoral": una palabra alcanza si en la sesión hay un solo ejercicio así.
  for (const word of words.filter((w) => w.length >= 4 && !VAGUE.has(w))) {
    const same = mine.filter((m) => plainExercise(m.name).split(" ").includes(word));
    if (same.length === 1) return { exercise: same[0], rest: words.filter((w) => w !== word) };
  }
  return null;
}

/** Corrige lo que el dictado del celular suele escuchar mal: "recién hice" llega como "resiste". */
export function fixDictation(text: string): string {
  return text.replace(/^(\s*)[sa]h?ora(?=\s)/i, "$1ahora").replace(/(^|\s)(?:resist(?:e|i|í|io|ió|o)|resi[eé]n)(?=\s|$)/gi, (match, space: string) => /resi[eé]n/i.test(match) ? `${space}recién` : `${space}recién hice`);
}

/** Sesión en la que el usuario va mostrando su rutina mientras entrena. */
export const BUILDING_TITLE = "Armando mi rutina";
export const FREE_TITLE = "Entrenamiento libre";
/** Sin lista cerrada de ejercicios: terminar uno no significa terminar el día. */
export const isOpenSession = (session: Session | null) => session?.title === BUILDING_TITLE || session?.title === FREE_TITLE;
/** Creada pero sin ningún ejercicio: no es "ya terminaste", es que falta cargarla. */
export const isStuckSession = (session: Session | null) => Boolean(session) && !session!.exercises.length && !isOpenSession(session);
export const isExerciseDone = (e: SessionExercise) => Boolean(e.stoppedEarly) || (e.targetSets > 0 && e.sets.length >= e.targetSets);
/** Los que cuentan para "ejercicio 3 de 6": los que se saltearon sin hacer ninguna serie quedan afuera. */
export const countedExercises = (session: Session | null) => session?.exercises.filter((e) => !(e.stoppedEarly && !e.sets.length)) ?? [];
/** Todavía no hizo ninguna serie hoy ni se habló de la entrada en calor. */
export const isFirstSetOfDay = (session: Session) => session.exercises.every((e) => !e.sets.length && !e.warmupChecked);
/** La entrada en calor se pregunta una vez por día, al elegir el primer ejercicio y antes de su primera serie. */
export const shouldAskWarmup = (session: Session, exercise: SessionExercise | null | undefined) => Boolean(exercise) && exercise!.exercise.modality !== "cardio" && isFirstSetOfDay(session);
export const WARMUP_QUESTION = "¿Arrancás con entrada en calor?";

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

/** Ejercicios de hoy con al menos una serie, en el orden en que se hicieron. */
export const doneToday = (session: Session | null) => (session?.exercises ?? []).filter((e) => e.sets.length)
  .sort((a, b) => a.sets[0].createdAt.localeCompare(b.sets[0].createdAt));

/** La sesión coloca primero el ejercicio elegido por el usuario. */
export function currentSessionExercise(session: Session | null): SessionExercise | null {
  if (!session) return null;
  if (isOpenSession(session)) {
    // Sin rutina armada, el actual es el último que nombró. Completarlo no manda de vuelta al primero:
    // sigue uno que haya anunciado con sus series y no empezó, o él mismo hasta que diga cuál viene.
    const list = [...session.exercises].sort((a, b) => a.position - b.position).filter((e) => !e.stoppedEarly || e.sets.length);
    const front = list[0];
    if (!front || !isExerciseDone(front)) return front ?? null;
    return list.find((e) => !e.stoppedEarly && e.targetSets > 0 && !e.sets.length) ?? (front.stoppedEarly || front.exercise.modality === "cardio" ? null : front);
  }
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
