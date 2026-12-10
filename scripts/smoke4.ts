import { startSession } from "@/lib/plan";
import { interpretVoice } from "@/lib/agent";
(async () => {
  const s = await startSession();
  for (const f of ["recien termine 3 series de press inclinado", "termine", "hice 2 series de press militar con 14 kilos"]) {
    const i: any = interpretVoice(f, s);
    console.log(f, "=>", i.type, i.entry ? `${i.entry.exerciseName} ${i.entry.sets}x${i.entry.reps}@${i.entry.weightKg} asumido:${i.entry.assumed} falta:${i.entry.missing}` : "");
  }
})();
