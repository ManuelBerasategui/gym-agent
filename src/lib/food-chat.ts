import { estimateMeal } from "@/lib/food";
import { plainExercise } from "@/lib/adaptive";

const num = (n: number) => new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(n);

/** "¿Cuántas calorías tiene una milanesa?": responde con la tabla del USDA. Así el coach no tira números de memoria. */
export function foodFactTurn(text: string): string | null {
  const t = plainExercise(text);
  if (!/\b(calorias?|kcal|proteinas?|carbohidratos?|carbos|hidratos|grasas?|macros|nutrientes)\b/.test(t) || !/\b(cuant[ao]s?|tienen?|aportan?)\b/.test(t)) return null;
  // Lo que gasta o lo que necesita no es un dato de tabla.
  if (/\b(quem\w*|gast\w*|necesito|deberia|tengo que|conviene|recomend\w*|por dia|diari\w*|llevo|comi hoy|voy hoy|rutina|serie|series)\b/.test(t)) return null;
  const asked = text.replace(/[¿?¡!]/g, " ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\b(calorias?|kcal|carbohidratos?|carbos|hidratos|grasas?|macros|nutrientes|cuant[ao]s?|tienen?|aportan?|hay|son|que)\b/gi, " ")
    .replace(/\bproteinas?\b(?!\s+en\s+polvo)/gi, " ");
  try {
    const { items, nutrients: n } = estimateMeal(asked);
    return `${items.map((i) => `${i.name} (${i.grams} g)`).join(" y ")}: unas ${num(n.caloriesKcal)} kcal, ${num(n.proteinG)} g de proteína, ${num(n.carbohydratesG)} g de carbohidratos y ${num(n.fatG)} g de grasas. Sale de la tabla del USDA; la porción lo cambia. Si lo comiste, anotalo en Comida.`;
  } catch { return null; }
}
