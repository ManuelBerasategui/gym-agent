export type FoodNutrients = { caloriesKcal: number; proteinG: number; carbohydratesG: number; fatG: number };
export type FoodItem = FoodNutrients & { id: string; name: string; portion: string };
export type FoodMealDraft = { name: string; items: FoodItem[]; nutrients: FoodNutrients; /** Palabras que no se pudieron estimar. */ unknown?: string[] };
export type FoodDiaryEntry = FoodMealDraft & { id: string; createdAt: string; photoUrl: string | null };
export type FoodHistoryDay = FoodNutrients & { date: string; meals: string[] };
