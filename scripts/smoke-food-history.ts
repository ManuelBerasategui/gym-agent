import { loadDemoHistory } from "@/lib/demo";
import { getFoodHistory } from "@/lib/food";
(async () => { await loadDemoHistory(); await loadDemoHistory(); const h = await getFoodHistory(); console.log(h.length, "dias"); h.forEach((d) => console.log(d.date, Math.round(d.caloriesKcal), "kcal |", d.meals.join(" / "))); })().catch((e) => { console.error("FALLO", e); process.exit(1); });
