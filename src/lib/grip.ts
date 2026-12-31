import { supabase } from "@/lib/supabase";
import { ensureAuth } from "@/lib/gym";
import { forgetCatalog, loadCatalog } from "@/lib/adaptive-session";
import { isOpenSession } from "@/lib/adaptive";
import { EMPTY_CHAT, type ChatState, type Session } from "@/types/gym";

// "Jalón agarre cerrado" son dos ejercicios: con las palmas hacia uno (invertido) o enfrentadas (triángulo).
export const INVERTED = "Jalón al pecho agarre cerrado invertido", NEUTRAL = "Jalón agarre cerrado";
const BASE = /\b(?:jalon(?:es)?|dorsalera|polea al pecho)(?: al pecho| dorsal)?\b/;
const FLIPPED = "al reves|invertid[oa]|supin[oa]|revers[oa]|(?:con )?(?:las )?palmas (?:hacia|para|a) (?:mi|vos|arriba|adentro|la cara)";
const FACING = "neutr[oa]|enfrentad[oa]s?|paralel[oa]|(?:con )?(?:el )?triangulo";
const CLOSED = "cerrad[oa]|estrech[oa]|angost[oa]";
const has = (source: string, text: string) => new RegExp(`\\b(?:${source})\\b`).test(text);
const low = (text: string) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Deja la frase con el nombre exacto del ejercicio y sin las palabras del agarre. */
function rename(text: string, name: string): string {
  return low(text).replace(new RegExp(`(?:[\\s,]+(?:y|con|pero|en))*\\s*(?:(?:el )?agarre\\s+)?\\b(?:${FLIPPED}|${FACING}|${CLOSED})\\b`, "g"), "").replace(BASE, name);
}

export type Grip = { text: string } | { ask: string; state: ChatState } | null;

/** Resuelve de qué jalón habla. null: la frase no es de esto. */
export function readGrip(text: string, state: ChatState, session: Session | null): Grip {
  const t = low(text);
  if (state.asking === "grip_confirm" && state.gripText && !BASE.test(t)) {
    if (/\b(hacia|reves|invertid\w*|supin\w*|mi|vos)\b/.test(t)) return { text: rename(state.gripText, INVERTED) };
    if (has(FACING, t)) return { text: rename(state.gripText, NEUTRAL) };
    return null;
  }
  if (!BASE.test(t) || /\banch[oa]\b/.test(t)) return null;
  if (has(FLIPPED, t)) return { text: rename(text, INVERTED) };
  if (!has(CLOSED, t)) return null;
  if (has(FACING, t)) return { text: rename(text, NEUTRAL) };
  // Si ya lo está haciendo hoy, o está en su rutina, no se pregunta de nuevo.
  const known = session?.exercises.filter((e) => [INVERTED, NEUTRAL].includes(e.exercise.name) && (e.sets.length || !isOpenSession(session))) ?? [];
  if (known.length === 1) return { text: rename(text, known[0].exercise.name) };
  return { ask: "¿Cómo lo agarrás: con las palmas hacia vos o enfrentadas?", state: { ...EMPTY_CHAT, asking: "grip_confirm", gripText: text } };
}

/** El invertido no está en el catálogo común: la primera vez se crea como ejercicio propio. */
export async function ensureInverted(): Promise<void> {
  if ((await loadCatalog()).some((e) => e.name === INVERTED)) return;
  const { error } = await supabase.from("exercises").insert({ name: INVERTED, owner: await ensureAuth(), muscle_group: "Espalda", swap_group: "espalda_vertical",
    default_sets: 3, default_reps: 10, default_weight_kg: 30, rest_seconds: 75, modality: "weights", equipment: "cable",
    aliases: ["jalon invertido", "jalon supino", "jalon al reves", "jalon al pecho agarre supino"] });
  if (error && error.code !== "23505") throw new Error(error.message);
  forgetCatalog();
}
