// Entiende lo que se dice mientras se entrena. Solo lee texto: no guarda nada.
import { cardioMetrics } from "@/lib/cardio";
import { hasPerformedCount, parsePerformed, plainExercise, reportsExercise } from "@/lib/adaptive";
import { wordsToDigits } from "@/lib/voice";

export type SpokenSet = {
  sets: number | null; // null = no dijo cuántas
  /** "las 3 series": es el total del ejercicio, no 3 más. */
  total: boolean;
  /** "la segunda serie" → 2 */
  ordinal: number | null;
  reps: number | null;
  repsPerSet?: number[];
  weightKg: number | null;
  /** Para cardio y ejercicios que se aguantan. */
  durationSeconds?: number;
  distanceKm?: number;
};

const ORDINALS: [RegExp, number][] = [[/\bprimera?\b/, 1], [/\bsegunda\b/, 2], [/\btercera?\b/, 3], [/\bcuarta\b/, 4], [/\bquinta\b/, 5], [/\bsexta\b/, 6]];

export function parseSpokenSet(text: string): SpokenSet {
  return { ...parseNumbers(text), ...cardioMetrics(text) };
}

function parseNumbers(text: string): SpokenSet {
  const t = plainExercise(text);
  let ordinal: number | null = null;
  if (/\b(primera?|segunda|tercera?|cuarta|quinta|sexta)\s+serie\b/.test(t) || /\b(hice|termine|complete|hago|termino)\s+la\s+(primera|segunda|tercera|cuarta|quinta|sexta)\b/.test(t))
    ordinal = ORDINALS.find(([re]) => re.test(t))?.[1] ?? null;
  let d = wordsToDigits(text).replace(/\b(?:serie|numero)\s+(?:numero\s+)?([1-9])\b(?!\s*(?:de|x|por|con|rep|k))/g, (_, n: string) => { ordinal ??= Number(n); return " "; });
  const total = /\blas\s+\d+\s+series\b/.test(d);
  const list = d.match(/\b\d+(?:\s*,\s*|\s+y\s+|\s+)\d+(?:(?:\s*,\s*|\s+y\s+|\s+)\d+)+\b/);
  if (list) {
    const repsPerSet = list[0].match(/\d+/g)!.map(Number);
    const rest = parseNumbers(d.replace(list[0], " "));
    if (repsPerSet.every((n) => n >= 1 && n <= 100)) return { ...rest, sets: repsPerSet.length, reps: repsPerSet[0], repsPerSet, total: false };
  }
  const base = parsePerformed(d);
  let sets = hasPerformedCount(d) ? base.sets : null, { reps, weightKg } = base;
  const take = (re: RegExp) => { const m = d.match(re); if (m) d = d.replace(m[0], " "); return m; };
  if (reps !== null || sets !== null || weightKg !== null) {
    take(/\b\d+\s*(?:series?\s*(?:de|x|por)?|x|por)\s*\d+(?:\s*(?:repeticiones|repes|reps?))?\b/);
    take(/\b\d+\s*series?\b/); take(/\b\d+\s*(?:repeticiones|repes|reps?|minutos?|mins?)\b/); take(/\b\d+(?:\.\d+)?\s*(?:kg|kgs|kilos?)\b/);
  }
  if (weightKg === null) { const m = take(/\bmancuernas?\s+de\s+(\d+(?:\.\d+)?)\b/); if (m) weightKg = +m[1]; }
  if (reps === null && weightKg === null) { const m = take(/\b(\d{1,2})\s+con\s+(\d+(?:\.\d+)?)\b/); if (m) { reps = +m[1]; weightKg = +m[2]; } }
  if (reps === null && sets === null) { const m = take(/\b([2-9])\s+de\s+(\d{1,2})\b/); if (m) { sets = +m[1]; reps = +m[2]; } }
  if (reps === null) { const m = take(/\bde\s+(\d{1,2})\b(?!\.)/); if (m) reps = +m[1]; }
  if (weightKg === null) { const m = take(/\bcon\s+(\d+(?:\.\d+)?)\b/); if (m) weightKg = +m[1]; }
  const left = (d.replace(/\b1\b/g, " ").match(/\b\d+(?:\.\d+)?\b/g) ?? []).map(Number);
  if (left.length === 1) {
    if (reps !== null && weightKg === null) weightKg = left[0];
    else if (reps === null && weightKg !== null && Number.isInteger(left[0])) reps = left[0];
    else if (reps === null && sets !== null && Number.isInteger(left[0])) reps = left[0];
  }
  return { sets, total, ordinal, reps: reps && reps <= 100 ? reps : null, weightKg };
}

/** Respuesta a "¿cuántas repeticiones y con cuánto peso?": acepta números sueltos. */
export function parseSetAnswer(text: string, noLoad: boolean, needs: { reps: boolean; weight: boolean }): SpokenSet {
  const spoken = parseSpokenSet(text);
  const numbers = (wordsToDigits(text).match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  if (spoken.reps === null && spoken.weightKg === null && numbers.length) {
    if (numbers.length >= 2 && !noLoad) return { ...spoken, reps: Math.round(numbers[0]), weightKg: numbers[1] };
    if (needs.reps && (Number.isInteger(numbers[0]) || !needs.weight)) return { ...spoken, reps: Math.round(numbers[0]) };
    return { ...spoken, weightKg: numbers[0] };
  }
  return spoken;
}

export const isYes = (text: string) => /^(si|sip|dale|obvio|claro|ok|okey|listo|de una|sii+|confirmo|por supuesto|si [a-z ]{1,24}|cerrar igual|cerremos|cerra|cerralo|terminar igual|ya estoy|estoy (?:aca|en el gimnasio))$/.test(plainExercise(text));
export const isNo = (text: string) => /^(no|nop|nah|todavia no|hoy no|ahora no|no [a-z ]{1,24}|seguir|sigo|cancelar)$/.test(plainExercise(text));

/** Pregunta algo en vez de contar algo. Estas las responde la IA, aunque haya un dato pendiente. */
export function isQuestion(text: string): boolean {
  const t = plainExercise(text).replace(/^(?:y|che|coach|pero|bueno|decime|contame|una pregunta)\s+/, "");
  if (reportsExercise(text) && !/[?¿]/.test(text)) return false;
  return /[?¿]/.test(text) || /^(cuanto|cuanta|cuantos|cuantas|que|como|por que|cual|cuales|cuando|donde|quien|puedo|deberia|conviene|sirve|es mejor|es malo|me recomendas|explicame|sabes)\b/.test(t);
}

/** "firm": lo dijo con todas las letras. "ask": un "terminé" suelto, que puede ser la serie. */
export function finishIntent(text: string): "firm" | "ask" | null {
  const t = plainExercise(text);
  if (/\bno (termine|terminamos)\b/.test(t)) return null;
  if (/\b(termine|terminamos|termino|listo|finalice|cerra|cerrar|cerremos|cierro|terminar|cortemos|corto|fin)\b.*\b(por hoy|entrenamiento|entreno|sesion|rutina|gimnasio|gym|dia)\b/.test(t)
    || /\b(no hago mas(?: nada)?|hasta aca (?:llegue|por hoy)|me voy a casa|ya me voy|me voy del gimnasio|por hoy (?:ya )?(?:esta|estamos|termine|listo|es todo|fue todo)|eso es todo)\b/.test(t)) return "firm";
  return /^(?:bueno |listo |ya |ok )?(termine|terminamos|termino|terminado|fin|cerrar|ya esta|ya termine|termine todo)$/.test(t) ? "ask" : null;
}

export const isLastExercise = (text: string) => /\b(ultimo ejercicio|es el ultimo|el ultimo que hago|con est[eo] (?:ya )?(?:termino|cierro)|despues de est[eo] (?:ya )?(?:termino|me voy))\b/.test(plainExercise(text));
export const isUndo = (text: string) => /\b(deshacer|deshace|borra(?:r|la|me)?(?: la)? ultima|me equivoque|anula(?:la)?)\b/.test(plainExercise(text));
export const isRepeat = (text: string) => /^(?:va |listo |hice |ya )?otra$|\b(otra (?:igual|mas|serie|asi)|una mas|lo mismo|igual que (?:antes|la anterior)|repeti la anterior|hice otra)\b/.test(plainExercise(text));
export const isAsPlanned = (text: string) => /\b(lo planeado|lo que toca(?:ba)?|lo sugerido|lo de siempre|lo que decia|tal cual)\b/.test(plainExercise(text));
export const isStarting = (text: string) => /\b(voy a hacer|(?:ahora )?(?:corro|troto|nado|camino|pedaleo|salgo a)|voy a|vamos a|voy con|vamos con|voy al?|ahora (?:hago|voy|hacemos|vamos|toca|me toca|sigo|viene)|hago|hoy hago|arranco|arrancamos|empiezo|empezamos|sigo con|paso a|pasamos a|pasemos a|cambio a|cambia(?:r|me)?(?: a)?|estoy (?:haciendo|con|por hacer|en)|quiero hacer|pone(?:me|r)?|mejor|vuelvo a|volvemos a|subo|bajo|pruebo)\b/.test(plainExercise(text));
/** Habla de otro día o de la rutina entera: no es el ejercicio de ahora. */
export const isAboutPlan = (text: string) => /\b(manana|pasado|lunes|martes|miercoles|jueves|viernes|sabados?|domingos?|rutina|semana|todos los dias|proxima vez)\b/.test(plainExercise(text));

const FILLER = new Set(("a al ahora aca alla ahi bueno che coach con creo dale de del el ella en es esa ese eso esta este esto fue fueron hoy la las le lo los me mi mis muy "
  + "nada no o ok para pero por primero pues que recien se si sin su tal tambien te toca un una uno unas unos va vamos ver voy y ya yo asi otra otro mas igual misma mismo "
  + "hice hago haciendo hacer termine termino terminar terminado complete completo acabo acabe meti levante llevo corri camine nade pedalee estoy estaba quiero sigo paso pasamos cambio arranco arrancar arrancamos empiezo empezar empezamos seguir pasar vuelvo volver volvemos subir subo subamos bajar bajo bajamos probar pruebo hasta hicimos trote salte reme salio salieron "
  + "serie series repeticion repeticiones repe repes rep reps kilo kilos kg kgs minuto minutos min mins segundo segundos seg hora horas media kilometro kilometros metros lastre chaleco aguante aguantando sali salir salgo sume sumale meteme agregame peso cada mano lado total bien facil duro dificil pesado justo primera segunda tercera cuarta quinta sexta primer tercer ultima ultimo ultimos "
  + "barra mancuerna mancuernas maquina polea cable x medio coma ejercicio poneme pone pantalla principal mejor listo luego despues entonces calor entrada entre calentamiento recién tanda tandas").split(" "));
/** Palabras con contenido que no supimos leer: si quedan, conviene que lo interprete la IA. */
export const unknownWords = (words: string[]) => words.filter((w) => w.length > 2 && !/^\d/.test(w) && !FILLER.has(w) && !/^\d+$/.test(wordsToDigits(w)));

/** "Terminé banca, ahora voy con laterales" → [lo hecho, lo que sigue]. */
export function splitDoneAndNext(text: string): [string, string] | null {
  const at = text.search(/[\s,.;]+(?:y\s+)?(?:ahora|paso a|sigo con|voy a hacer|voy con|arranco)\b/i);
  if (at <= 0) return null;
  const done = text.slice(0, at), next = text.slice(at).replace(/^[\s,.;]+/, "");
  return reportsExercise(done) && !reportsExercise(next) ? [done, next] : null;
}

/** Dolor o lesión, sin confundirlo con "no me duele" o "no tengo ninguna lesión". Ante la duda, cuenta como dolor. */
export function mentionsPain(plain: string): boolean {
  const word = "(?:dolor|duele|dolio|molesta|lesion|mareo|maread)\\w*";
  return new RegExp(word).test(plain.replace(new RegExp(`\\b(?:no (?:me |tengo |siento |tuve )(?:ya |mas )?(?:ningun[ao]? )?|sin (?:ningun[ao]? )?)${word}`, "g"), ""));
}

// "descansi", "descanzo": el dictado y el apuro escriben de todo.
const REST = /\b(?:descan[sz]\w*|timer|temporizador|reloj|cronometro)\b/;
const REST_ORDER = /\b(?:pon\w*|arranc\w*|inici\w*|activ\w*|empez\w*|marc\w*|dame|tirame)\b/;

/** "Poneme 2 minutos de descanso" pone el reloj; "¿descanso poco con 40 segundos?" es una pregunta para el coach. */
export function asksForTimer(text: string): boolean {
  const t = plainExercise(text);
  return REST.test(t) && (!isQuestion(text) || REST_ORDER.test(t));
}

function restSeconds(text: string): number | null {
  const plain = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/\bmedio minuto\b/.test(plain)) return 30;
  if (/(?:^|[^a-z])(?:un )?minuto y medio\b/.test(plain)) return 90;
  const t = wordsToDigits(plain.replace(/(\d+|[a-z]+)\s+minutos?\s+y\s+medio\b/, "$1 y medio minutos"));
  const clock = t.match(/\b(\d{1,2}):(\d{2})\b/);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const minutes = t.match(/(\d+(?:[.,]\d+)?)\s*(?:minutos?|mins?|m)\b/), seconds = t.match(/(\d+)\s*(?:segundos?|segs?|s)\b/);
  if (minutes || seconds) return Math.round(Number(minutes?.[1].replace(",", ".") ?? 0) * 60) + Number(seconds?.[1] ?? 0);
  // "Descanso 90", "descanso 2": un número suelto y chico son minutos.
  const bare = t.match(/\b(\d{1,3})\b(?!\s*(?:kg|kilos?|x|por|rep|series?))/);
  return bare && Number(bare[1]) > 1 ? Number(bare[1]) <= 10 ? Number(bare[1]) * 60 : Number(bare[1]) : null;
}

export type RestRequest = {
  /** null: no dijo cuánto, va el descanso del ejercicio. 0: cortar el reloj. */
  seconds: number | null;
  /** Lo demás que dijo en la misma frase ("hice 10 con 40"). */
  rest: string;
};

/** Pide descansar ahora. null si habla de otra cosa: el día de descanso, una pregunta o algo que ya pasó. */
export function restRequest(text: string): RestRequest | null {
  if (!asksForTimer(text) || isAboutPlan(text)) return null;
  const t = plainExercise(text);
  if (/\b(?:no (?:voy a |quiero |necesito )?descan[sz]\w*|(?:hoy|dia de|dias de) descan[sz]\w*|ya descan[sz]\w*|descan[sz]\w* (?:hoy|poco|mucho|mal|bien|entre))\b/.test(t)) return null;
  const clause = /(?:\b(?:y|ahora|voy a|me voy a|vamos a|arranco|arrancame|arranca|empiezo|pone(?:me|le)?|dame|con|el|un|tu|mi|a|de)\s+|\b\d+(?:[.,]\d+)?\s*(?:minutos?|segundos?|min|seg)\s+de\s+)*\b(?:descan[sz][a-záéíóú]*|timer|temporizador|reloj|cron[oó]metro)(?:\d[.,]\d|[^,.;])*?(?=\s+y\s+(?!medio)|\s+(?:ahora|despu[eé]s)\s|[,.;]|$)/i;
  const rest = reportsExercise(text) ? text.replace(clause, " ").replace(/^[\s,.;]+|[\s,.;]+$/g, "").replace(/\s+/g, " ") : "";
  if (/\b(?:cort\w*|par[ae]\w*|fren\w*|salte\w*|sac[ao]\w*|deten\w*|cancel\w*|apag\w*|termin\w*)\s+(?:el |la |ya )*(?:descanso|timer|temporizador|reloj|cronometro)\b/.test(t)) return { seconds: 0, rest: "" };
  const said = restSeconds(rest ? text.match(clause)?.[0] ?? text : text);
  if (said !== null) return said >= 5 && said <= 3600 ? { seconds: said, rest } : null;
  const plain = /^(?:(?:bueno|dale|listo|ok|ahora|ya|y|che|coach) )*(?:(?:me )?voy a descan[sz]\w*|vamos a descan[sz]\w*|descan[sz](?:o|i|ando)|(?:me )?tomo un descanso|estoy descan[sz]ando|(?:pon\w*|arranc\w*|inici\w*|activ\w*|empez\w*|empiezo|dame|tirame) (?:el |un |mi )?(?:descanso|timer|temporizador|reloj|cronometro))(?: (?:un (?:toque|poco|rato|cacho|ratito)|ahora|ya|entonces|dale))*$/;
  return plain.test(t) || (rest && /\bdescan[sz]\w*/.test(t)) ? { seconds: null, rest } : null;
}
