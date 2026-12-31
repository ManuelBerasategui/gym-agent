import { foodDay, nowDate } from "@/lib/clock";
import { supabase } from "@/lib/supabase";
import { ensureAuth } from "@/lib/gym";
import { wordsToDigits } from "@/lib/voice";
import type { FoodDiaryEntry, FoodHistoryDay, FoodItem, FoodMealDraft, FoodNutrients } from "@/types/food";

// Valores aproximados por porción: [nombre, unidad, gramos, kcal, proteínas, carbos, grasas, alias sin tildes]
type Row = [string, string, number, number, number, number, number, string[]];
const FOODS: Row[] = [
  ["Milanesa de carne", "unidad", 150, 390, 33, 20, 20, ["milanesa de carne", "milanesa", "mila"]],
  ["Milanesa de pollo", "unidad", 150, 350, 35, 20, 14, ["milanesa de pollo", "suprema"]],
  ["Milanesa napolitana", "unidad", 220, 540, 43, 25, 30, ["milanesa napolitana", "napolitana"]],
  ["Asado", "porción", 200, 560, 48, 0, 40, ["asado", "tira de asado", "parrillada"]],
  ["Vacío", "porción", 200, 460, 52, 0, 27, ["vacio"]],
  ["Bife", "porción", 180, 390, 48, 0, 21, ["bife de chorizo", "bife", "churrasco", "carne"]],
  ["Pollo", "porción", 180, 300, 54, 0, 8, ["pechuga de pollo", "pata muslo", "pechuga", "pollo"]],
  ["Pescado", "porción", 180, 220, 40, 0, 6, ["merluza", "pescado", "salmon"]],
  ["Atún", "lata", 120, 140, 31, 0, 1, ["atun"]],
  ["Choripán", "unidad", 200, 560, 21, 42, 34, ["choripan", "chori"]],
  ["Hamburguesa", "unidad", 220, 540, 28, 42, 28, ["hamburguesa"]],
  ["Empanada", "unidad", 90, 250, 10, 24, 12, ["empanada"]],
  ["Pizza", "porción", 110, 290, 12, 34, 12, ["pizza", "muzzarella", "muzza"]],
  ["Fideos", "plato", 250, 390, 13, 76, 3, ["fideo", "pasta", "tallarin", "tallarines", "spaghetti"]],
  ["Ñoquis", "plato", 250, 370, 10, 78, 2, ["noqui"]],
  ["Ravioles", "plato", 250, 430, 18, 62, 12, ["raviol", "ravioles", "sorrentino"]],
  ["Arroz", "porción", 180, 235, 4.5, 51, 0.5, ["arroz"]],
  ["Puré de papas", "porción", 200, 220, 4, 34, 8, ["pure de papa", "pure"]],
  ["Papas fritas", "porción", 150, 450, 5, 58, 22, ["papas frita", "papa frita"]],
  ["Papa", "porción", 180, 155, 4, 36, 0.2, ["papas", "papa", "batata"]],
  ["Ensalada", "plato", 200, 110, 2, 10, 7, ["ensalada mixta", "ensalada", "verduras", "verdura"]],
  ["Huevo", "unidad", 50, 75, 6.3, 0.5, 5, ["huevo revuelto", "huevo"]],
  ["Tortilla de papas", "porción", 180, 330, 11, 27, 20, ["tortilla de papa", "tortilla"]],
  ["Tarta", "porción", 170, 380, 14, 30, 23, ["tarta de verdura", "tarta de jamon y queso", "tarta"]],
  ["Guiso de lentejas", "plato", 350, 440, 25, 52, 15, ["guiso de lentejas", "lentejas", "guiso", "locro"]],
  ["Tostado", "unidad", 160, 420, 22, 38, 20, ["tostado", "sandwich de jamon y queso", "sandwich", "sanguche"]],
  ["Pan", "rodaja", 35, 93, 3, 18, 1, ["pan", "tostada"]],
  ["Queso", "feta", 30, 100, 7, 0.7, 8, ["queso"]],
  ["Jamón", "feta", 25, 30, 4.5, 0.5, 1, ["jamon"]],
  ["Medialuna", "unidad", 45, 175, 3.5, 22, 8, ["medialuna", "factura"]],
  ["Alfajor", "unidad", 50, 215, 3, 31, 9, ["alfajor"]],
  ["Dulce de leche", "cucharada", 20, 63, 1.2, 11, 1.5, ["dulce de leche"]],
  ["Yogur", "unidad", 190, 140, 7, 20, 3.5, ["yogur", "yogurt"]],
  ["Avena", "porción", 40, 152, 5.3, 26, 2.8, ["avena"]],
  ["Leche", "vaso", 200, 100, 6.5, 9.5, 3.2, ["leche"]],
  ["Café con leche", "taza", 200, 75, 4.5, 7, 2.5, ["cafe con leche"]],
  ["Mate o infusión", "porción", 200, 2, 0, 0, 0, ["mate", "cafe", "te"]],
  ["Banana", "unidad", 120, 107, 1.3, 27, 0.4, ["banana"]],
  ["Manzana", "unidad", 180, 94, 0.5, 25, 0.3, ["manzana"]],
  ["Fruta", "porción", 150, 80, 1, 20, 0.3, ["ensalada de fruta", "fruta", "naranja", "mandarina", "pera"]],
  ["Proteína en polvo", "medida", 30, 120, 24, 3, 1.5, ["batido de proteina", "proteina", "whey"]],
  ["Gaseosa", "vaso", 250, 105, 0, 26, 0, ["gaseosa", "coca"]],
  ["Cerveza", "vaso", 330, 142, 1.5, 12, 0, ["cerveza", "birra"]],
  ["Helado", "porción", 120, 250, 4.5, 29, 13, ["helado"]],
];
const MATCHERS = FOODS.flatMap((row) => row[7].map((alias) => ({ row, alias }))).sort((a, b) => b.alias.length - a.alias.length);
const STOP = new Set("de con y la el los las un una a al del en mi me comi almorce cene desayune merende hoy plato platos porcion porciones vaso vasos taza tazas unidad unidades rodaja rodajas feta fetas lata latas medida grande chico chica poco algo agua sin sal gramos gr g gratinado casero casera pedazo pedazos".split(" "));
const r1 = (n: number) => Math.round(n * 10) / 10;

/** "2 empanadas y ensalada" -> estimación revisable. No guarda nada. */
export function estimateMeal(description: string): FoodMealDraft {
  let text = ` ${wordsToDigits(description.replace(/\bmedia pizza\b/gi, "4 porciones de pizza").replace(/\b(una |1 )?pizza entera\b/gi, "8 porciones de pizza").replace(/\bmedi[oa]\b/gi, "0.5").replace(/[;:()\n+]/g, " ")).replace(/,/g, " ")} `;
  // normalize() de voz saca los puntos: recomponemos el medio
  text = text.replace(/ 0 5 /g, " 0.5 ");
  const found: { at: number; item: FoodItem }[] = [];
  for (const { row, alias } of MATCHERS) {
    const re = new RegExp(`(?:(?<![\\d.])(\\d+(?:\\.\\d+)?)\\s*(gramos|grs?|g)?\\s+)?(?:(?:porcion|plato|vaso|taza|rodaja|feta|lata|medida|unidad|pedazo)(?:es|s)?\\s+)?(?:de\\s+)?(?<![a-z])${alias}(?:es|s)?(?![a-z])`);
    const m = text.match(re);
    if (!m) continue;
    const [name, unit, grams, kcal, p, c, f] = row;
    const n = m[1] ? +m[1] : 1;
    const q = Math.min(20, Math.max(0.1, m[2] ? n / grams : n));
    const g = Math.round(grams * q);
    found.push({ at: m.index ?? 0, item: { id: `${name}-${found.length}`, name, portion: m[2] ? `${g} g` : `${String(q).replace(".", ",")} ${unit}, unos ${g} g`,
      caloriesKcal: Math.round(kcal * q), proteinG: r1(p * q), carbohydratesG: r1(c * q), fatG: r1(f * q) } });
    text = text.replace(re, " ".repeat(m[0].length));
  }
  if (!found.length) throw new Error("No reconocí esa comida. Probá con algo como \"milanesa con puré\" o \"2 empanadas\".");
  const items = found.sort((a, b) => a.at - b.at).map((x) => x.item);
  const sum = (k: keyof FoodNutrients) => r1(items.reduce((t, i) => t + i[k], 0));
  return {
    name: items.map((i) => i.name).join(", ").slice(0, 200), items,
    nutrients: { caloriesKcal: sum("caloriesKcal"), proteinG: sum("proteinG"), carbohydratesG: sum("carbohydratesG"), fatG: sum("fatG") },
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
