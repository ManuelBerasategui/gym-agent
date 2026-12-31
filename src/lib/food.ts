import { FOOD_ROWS } from "@/lib/food-data";
import { foodDay, nowDate } from "@/lib/clock";
import { supabase } from "@/lib/supabase";
import { ensureAuth } from "@/lib/gym";
import { wordsToDigits } from "@/lib/voice";
import type { FoodDiaryEntry, FoodHistoryDay, FoodItem, FoodMealDraft, FoodNutrients } from "@/types/food";

// Cada palabra puede venir en plural: "empanadas de carne", "papas fritas".
const loose = (alias: string) => alias.split(" ").map((w) => w.length > 2 ? `${w}(?:es|s)?` : w).join("\\s+");
const MATCHERS = FOOD_ROWS.flatMap((row) => row.alias.map((alias) => ({ row, alias, find: loose(alias) }))).sort((a, b) => b.alias.length - a.alias.length);
const STOP = new Set("de con y la el los las un una a al del en mi me comi almorce cene desayune merende hoy plato platos porcion porciones vaso vasos taza tazas unidad unidades rodaja rodajas feta fetas lata latas medida medidas pote potes copa copas botella botellas bocha bochas pieza piezas cucharada cucharadas cucharadita cucharaditas grande chico chica poco algo agua sin sal gramos gr g kg kilo kilos ml cc gratinado casero casera pedazo pedazos".split(" "));
const r1 = (n: number) => Math.round(n * 10) / 10;
const nutrientsOf = (per100: number[], grams: number): FoodNutrients => ({ caloriesKcal: Math.round(per100[0] * grams / 100), proteinG: r1(per100[1] * grams / 100), carbohydratesG: r1(per100[2] * grams / 100), fatG: r1(per100[3] * grams / 100) });
const total = (items: FoodItem[]): FoodNutrients => {
  const sum = (k: keyof FoodNutrients) => r1(items.reduce((t, i) => t + i[k], 0));
  return { caloriesKcal: sum("caloriesKcal"), proteinG: sum("proteinG"), carbohydratesG: sum("carbohydratesG"), fatG: sum("fatG") };
};
const plural = (unit: string, n: number) => n === 1 ? unit : unit.endsWith("n") ? `${unit.slice(0, -2)}ones` : /[aeiou]$/.test(unit) ? `${unit}s` : `${unit}es`;

/** Cambia los gramos de un alimento de la estimación y recalcula todo. */
export function withGrams(draft: FoodMealDraft, id: string, grams: number): FoodMealDraft {
  const g = Math.min(3000, Math.max(1, Math.round(grams)));
  const items = draft.items.map((i) => i.id === id && i.per100 ? { ...i, grams: g, portion: `${g} g`, ...nutrientsOf(i.per100, g) } : i);
  return { ...draft, items, nutrients: total(items) };
}
export function withoutItem(draft: FoodMealDraft, id: string): FoodMealDraft {
  const items = draft.items.filter((i) => i.id !== id);
  return { ...draft, items, nutrients: total(items), name: items.map((i) => i.name).join(", ").slice(0, 200) };
}

/**
 * "2 empanadas y ensalada" -> estimación revisable. No guarda nada.
 * Cuenta: valores por 100 g del USDA × gramos ÷ 100. La IA no interviene.
 */
export function estimateMeal(description: string): FoodMealDraft {
  let text = ` ${wordsToDigits(description.replace(/(\d),(\d)/g, "$1.$2").replace(/\bmedia pizza\b/gi, "4 porciones de pizza").replace(/\b(una |1 )?pizza entera\b/gi, "8 porciones de pizza").replace(/\bun cuarto de kilo\b/gi, "250 gramos").replace(/\bmedio kilo\b/gi, "500 gramos").replace(/\bmedi[oa]\b/gi, "0.5").replace(/[;:()\n+]/g, " ")).replace(/,/g, " ")} `;
  // normalize() de voz saca los puntos: recomponemos el medio
  text = text.replace(/ 0 5 /g, " 0.5 ");
  const found: { at: number; item: FoodItem }[] = [];
  for (const { row, find } of MATCHERS) {
    const re = new RegExp(`(?:(?<![\\d.])(\\d+(?:\\.\\d+)?)\\s*(gramos?|grs?|g|kilos?|kg|ml|cc|litros?|l)?\\s+(?:de\\s+)?)?(?:(porcion|plato|vaso|taza|rodaja|feta|lata|medida|unidad|pedazo|pote|copa|botella|bocha|pieza|scoop|cucharadita|cucharada)(?:es|s)?\\s+)?(?:de\\s+)?(?<![a-z])${find}(?![a-z])`);
    const m = text.match(re);
    if (!m) continue;
    const n = m[1] ? +m[1] : 1;
    // Una cucharada de algo que se mide distinto: 15 g, o 5 g si es cucharadita.
    const spoon = m[3] && m[3] !== row.unit ? m[3] === "cucharada" ? 15 : m[3] === "cucharadita" ? 5 : 0 : 0;
    const weighed = Boolean(m[2]), scale = weighed ? /^(k|l)/.test(m[2]) ? 1000 : 1 : spoon || row.grams;
    const g = Math.min(3000, Math.max(1, Math.round(scale * (weighed ? n : Math.min(20, Math.max(0.1, n))))));
    found.push({ at: m.index ?? 0, item: { id: `${row.name}-${found.length}`, name: row.name, grams: g, per100: row.per100,
      portion: weighed ? `${g} g` : `${String(n).replace(".", ",")} ${spoon ? plural(m[3], n) : plural(row.unit, n)}, unos ${g} g`,
      ...(row.usda ? { source: row.usda } : {}), ...(row.code ? { sourceCode: String(row.code) } : {}), ...(row.near ? { near: true } : {}), ...(row.recipe ? { recipe: row.recipe } : {}), ...nutrientsOf(row.per100, g) } });
    text = text.replace(re, " ".repeat(m[0].length));
  }
  if (!found.length) throw new Error("No reconocí esa comida. Probá con algo como \"milanesa con puré\" o \"2 empanadas\".");
  const items = found.sort((a, b) => a.at - b.at).map((x) => x.item);
  return {
    name: items.map((i) => i.name).join(", ").slice(0, 200), items, nutrients: total(items),
    unknown: [...new Set(text.split(/\s+/).filter((w) => w.length > 2 && !/\d/.test(w) && !STOP.has(w)))],
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const today = () => nowDate().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });

export async function getFoodDiary(date = today()): Promise<FoodDiaryEntry[]> {
  const uid = await ensureAuth();
  const { data, error } = await supabase.from("food_meals").select("*").eq("user_id", uid).eq("food_date", date).order("created_at", { ascending: false });
  if (error) throw new Error("No pudimos cargar tus comidas.");
  return Promise.all((data ?? []).map(async (r: any) => {
    const photo = r.photo_path ? (await supabase.storage.from("food-photos").createSignedUrl(r.photo_path, 3600)).data?.signedUrl ?? null : null;
    return { id: r.id, name: r.name, items: r.items, createdAt: r.created_at, photoUrl: photo,
      nutrients: { caloriesKcal: Number(r.calories_kcal), proteinG: Number(r.protein_g), carbohydratesG: Number(r.carbohydrates_g), fatG: Number(r.fat_g) } };
  }));
}

/** Totales por día de los días anteriores a hoy, del más nuevo al más viejo. */
export async function getFoodHistory(days = 14): Promise<FoodHistoryDay[]> {
  const uid = await ensureAuth();
  const since = new Date(nowDate().getTime() - days * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const { data, error } = await supabase.from("food_meals").select("food_date, name, calories_kcal, protein_g, carbohydrates_g, fat_g")
    .eq("user_id", uid).gte("food_date", since).lt("food_date", today()).order("food_date", { ascending: false }).order("created_at");
  if (error) throw new Error("No pudimos cargar tus comidas anteriores.");
  const byDay = new Map<string, FoodHistoryDay>();
  for (const r of (data ?? []) as any[]) {
    const d: FoodHistoryDay = byDay.get(r.food_date) ?? { date: r.food_date, meals: [], caloriesKcal: 0, proteinG: 0, carbohydratesG: 0, fatG: 0 };
    d.meals.push(r.name); d.caloriesKcal += Number(r.calories_kcal); d.proteinG += Number(r.protein_g); d.carbohydratesG += Number(r.carbohydrates_g); d.fatG += Number(r.fat_g);
    byDay.set(r.food_date, d);
  }
  return [...byDay.values()];
}

export async function saveFoodMeal(photo: File | null, draft: FoodMealDraft): Promise<void> {
  const uid = await ensureAuth();
  let path: string | null = null;
  if (photo) {
    path = `${uid}/${crypto.randomUUID()}`;
    const { error } = await supabase.storage.from("food-photos").upload(path, photo, { contentType: photo.type });
    if (error) throw new Error("No pudimos subir la foto. Probá con otra o guardá la comida sin foto.");
  }
  const { error } = await supabase.from("food_meals").insert({ ...foodDay(), name: draft.name, items: draft.items, photo_path: path, calories_kcal: draft.nutrients.caloriesKcal,
    protein_g: draft.nutrients.proteinG, carbohydrates_g: draft.nutrients.carbohydratesG, fat_g: draft.nutrients.fatG });
  if (error) {
    if (path) await supabase.storage.from("food-photos").remove([path]);
    throw new Error("No pudimos guardar esta comida. Probá de nuevo.");
  }
}

export async function deleteFoodMeal(id: string): Promise<void> {
  await ensureAuth();
  const { data, error } = await supabase.from("food_meals").delete().eq("id", id).select("photo_path").single();
  if (error) throw new Error("No pudimos borrar esta comida.");
  if (data?.photo_path) await supabase.storage.from("food-photos").remove([data.photo_path]);
}
