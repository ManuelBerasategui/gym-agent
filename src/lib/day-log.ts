// Registro de hoy: qué hizo, serie por serie. Sale de lo guardado, nunca de la IA.
import { doneToday, findExercise, plainExercise } from "@/lib/adaptive";
import { effortLabel } from "@/lib/effort";
import { isAboutPlan, unknownWords } from "@/lib/workout-parse";
import type { Exercise, Session, SessionExercise } from "@/types/gym";

export type LogEntry = { id: string; name: string; warmup: boolean; sets: string[] };
export const ordinal = (n: number) => `${n}.ª`;

const label = (e: SessionExercise, i: number) => {
  const s = e.sets[i], { modality } = e.exercise;
  return modality === "cardio" || modality === "calisthenics" ? effortLabel(e.exercise, s) : `${s.reps} ${s.reps === 1 ? "repetición" : "repeticiones"} × ${String(s.weightKg).replace(".", ",")} kg`;
};
export const dayLog = (session: Session | null): LogEntry[] => doneToday(session).map((e) => ({ id: e.id, name: e.exercise.name, warmup: Boolean(e.warmupDone), sets: e.sets.map((_, i) => label(e, i)) }));

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const lines = (e: LogEntry) => e.sets.map((s, i) => `${ordinal(i + 1)}: ${s}`).join("\n");
const ORDER = [/\bprimer[ao]?\b/, /\bsegund[ao]\b/, /\btercer[ao]?\b/, /\bcuart[ao]\b/, /\bquint[ao]\b/, /\bsext[ao]\b/];
const ASKING = new Set("cuanto cuanta cuantos cuantas que cual cuales como con peso hice hago llevo llevamos vengo venia haciendo hicimos hecho hechas tengo van meti levante levantado use usé registro registre registraste anotaste anotadas anote anotado resumen total hoy ahora hasta momento entrenamiento entreno sesion ejercicio ejercicios decime mostrame dame pasame repetime recordame acordate veces lista fueron era eran ultima anterior dentro este mismo dia todo mostrar ver quiero puedo podes".split(" "));

/** Responde "¿cuántas series hice de curl?", "¿con cuánto hice la primera?", "¿qué hice hoy?". null si pregunta otra cosa. */
export function answerDayLog(text: string, session: Session | null, catalog: Exercise[]): string | null {
  const t = plainExercise(text);
  const done = /\b(hice|hicimos|llevo|llevamos|vengo haciendo|van|meti|levante|hecho|hechas|hecha|use|registr\w*|anot\w*|resumen)\b/.test(t);
  if (!done || !/\b(cuant[oa]s?|que|cual(?:es)?|como|registro|resumen|decime|mostrame|dame|pasame|repetime|recordame)\b/.test(t)) return null;
  if (/\b(ayer|semana|mes|meses|ano|pasad[oa]|vez|siempre|calorias?|kcal|proteinas?|comi|comida|deberia|conviene|recomend\w*|tendria|falta\w*|quedan?|mejor|mal|bien|record|progres\w*|estoy|dormi\w*|descans\w*|tiempo|minutos)\b/.test(t) || (isAboutPlan(text) && !/\bhoy\b/.test(t))) return null;
  // Contar algo ("hice 10 con 40") no es preguntar.
  if (/\d/.test(t) && !/[?¿]/.test(text) && !/^(cuant|que|con cuant|decime|mostrame)/.test(t)) return null;

  const all = doneToday(session), log = dayLog(session);
  // Primero lo que hizo hoy: "curl de bicep" alcanza si hay un solo curl de bíceps.
  const words = t.split(" ").filter((w) => w.length > 3 && !ASKING.has(w) && !/^series?$|^repes?$|^repeticion|^kilos?$/.test(w));
  const stem = (w: string) => w.replace(/s$/, "");
  const mine = words.length ? all.filter((e) => { const name = plainExercise(`${e.exercise.name} ${(e.exercise.aliases ?? []).join(" ")}`).split(" ").map(stem); return words.filter((w) => !ORDER.some((o) => o.test(w))).every((w) => name.includes(stem(w))); }) : [];
  const named = words.some((w) => !ORDER.some((o) => o.test(w)));
  const found = named ? findExercise(text, catalog, session) : null;
  let picked: SessionExercise[] = [];
  if (named) {
    const exact = found && all.find((e) => e.exercise.id === found.exercise.id);
    picked = exact ? [exact] : mine;
    if (!picked.length) {
      if (!found || unknownWords(found.rest.filter((w) => !ASKING.has(w))).length) return null;
      return log.length ? `Hoy no tengo ninguna serie anotada de ${found.exercise.name}. Llevás: ${log.map((e) => `${e.name} (${e.sets.length})`).join(", ")}.` : `Hoy no tengo ninguna serie anotada de ${found.exercise.name}.`;
    }
  }
  if (!log.length) return "Hoy todavía no tengo ninguna serie anotada.";

  const whole = !named && (/\b(hoy|total|ejercicios|todo|entrenamiento|registro|resumen)\b/.test(t) || /^(?:y )?que (?:hice|llevo|hicimos)$/.test(t));
  const recent = [...all].sort((a, b) => b.sets.at(-1)!.createdAt.localeCompare(a.sets.at(-1)!.createdAt))[0];
  const target = picked.length ? picked : whole ? [] : [recent];
  const nth = /\bultima serie|la ultima\b/.test(t) ? -1 : ORDER.findIndex((o) => o.test(t)) + 1;
  if (nth && target.length === 1) {
    const e = target[0], n = nth === -1 ? e.sets.length : nth;
    return n > e.sets.length ? `En ${e.exercise.name} llevás ${plural(e.sets.length, "serie", "series")}. La ${ordinal(n)} todavía no está anotada.` : `La ${ordinal(n)} de ${e.exercise.name}: ${label(e, n - 1)}.`;
  }
  const total = `En total hoy: ${plural(log.reduce((n, e) => n + e.sets.length, 0), "serie", "series")} en ${plural(log.length, "ejercicio", "ejercicios")}.`;
  if (target.length) {
    const body = target.map((e) => { const entry = log.find((x) => x.id === e.id)!; return e.exercise.modality === "cardio" ? `Hoy hiciste ${entry.name}: ${entry.sets.join(" y ")}.` : `Hoy hiciste ${plural(entry.sets.length, "serie", "series")} de ${entry.name}.\n${lines(entry)}`; }).join("\n\n");
    return named || log.length < 2 ? body : `${body}\n${total}`;
  }
  return `${log.map((e) => `${e.name}\n${lines(e)}`).join("\n\n")}\n\n${total}`;
}
