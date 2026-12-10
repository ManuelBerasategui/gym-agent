import { deleteFoodMeal, estimateMeal, getFoodDiary, saveFoodMeal } from "@/lib/food";
(async () => {
  for (const t of ["milanesa con puré", "dos empanadas y ensalada", "200 gramos de pollo con arroz", "media pizza", "café con leche con 3 medialunas", "sushi con arroz", "te de manzanilla", "xyz"])
    try { const d = estimateMeal(t); console.log(t, "=>", d.items.map((i) => `${i.name} [${i.portion}] ${i.caloriesKcal}`).join(" + "), JSON.stringify(d.nutrients), "?", d.unknown); } catch (e) { console.log(t, "=>", (e as Error).message); }
  const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  await saveFoodMeal(new File([png], "a.png", { type: "image/png" }), estimateMeal("milanesa con puré"));
  const d = await getFoodDiary(); console.log("guardadas", d.length, d[0].name, "foto", (await fetch(d[0].photoUrl!)).status);
  await deleteFoodMeal(d[0].id); console.log("tras borrar", (await getFoodDiary()).length);
})().catch((e) => { console.error("FALLO", e); process.exit(1); });
