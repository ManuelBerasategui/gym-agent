import { chatTurn } from "@/lib/chat";
import { bootAgent, getCalendar, getHistory } from "@/lib/agent";
import { startSession } from "@/lib/plan";
import { loadDemoHistory } from "@/lib/demo";
import { EMPTY_CHAT, type ChatState } from "@/types/gym";
(async () => {
  await loadDemoHistory(); const h = await getHistory(); console.log("historial demo:", h.length, h[0], h.at(-1)); await loadDemoHistory(); console.log("repetido:", (await getHistory()).length);
  let session: any = await startSession("push"); const boot = await bootAgent(); console.log("racha", (boot as any).streak, boot.brief.headline);
  let state: ChatState = EMPTY_CHAT;
  for (const m of ["quiero hacer press banca", "hice 3 series de press banca", "40 kilos y 8 repes", "recien termine 2 series de press inclinado", "18 y 10", "asdf", "gracias", "quiero hacer algo distinto", "cuanto peso uso?", "quiero hacer piernas hoy", "hice 2 series de sentadilla con 50 kilos y 8 repes", "mejor espalda", "la maquina esta ocupada", "termine"]) {
    const r = await chatTurn(m, state, { session, brief: boot.brief }); state = r.state; session = r.session; console.log(">", m, "\n  ", r.reply.slice(0, 170));
  }
})().catch((e) => { console.error("FALLO", e); process.exit(1); });
