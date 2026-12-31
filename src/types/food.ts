export type FoodNutrients = { caloriesKcal: number; proteinG: number; carbohydratesG: number; fatG: number };
export type FoodItem = FoodNutrients & {
  id: string; name: string; portion: string;
  /** Desde el 31/12/2026: con qué se calculó. Las comidas anteriores no lo tienen. */
  grams?: number; per100?: number[]; /** Alimento de la tabla del USDA. */ source?: string; sourceCode?: string; near?: boolean; /** Ingredientes sumados. */ recipe?: string[]; /** Los valores salen de la etiqueta de este producto. */ label?: string;
};
export type FoodMealDraft = { name: string; items: FoodItem[]; nutrients: FoodNutrients; /** Palabras que no se pudieron estimar. */ unknown?: string[] };
export type FoodDiaryEntry = FoodMealDraft & { id: string; createdAt: string; photoUrl: string | null };
export type FoodHistoryDay = FoodNutrients & { date: string; meals: string[] };
