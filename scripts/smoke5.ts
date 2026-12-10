import { bootAgent } from "@/lib/agent";
import { sendToCoach } from "@/lib/chat";
import { saveProfile } from "@/lib/plan";
import { EMPTY_CHAT, type ChatMessage } from "@/types/gym";
(async () => {
  const boot = await bootAgent(); let session = boot.session, state = EMPTY_CHAT; const msgs: ChatMessage[] = [];
  console.log("perfil", JSON.stringify((await saveProfile({ goal: "strength", daysPerWeek: 3, heightCm: 178, weightKg: 80 })).profile));
  for (const t of ["hola", "armame una rutina", "pecho", "recien termine 3 series de press inclinado", "18 kilos y 10 repes", "hice 2 series de sentadilla con 60", "8", "deshacer", "maquina ocupada", "termine"]) {
    msgs.push({ role: "user", text: t });
    const r = await sendToCoach(msgs, state, { session, brief: boot.brief });
    state = r.state; session = r.session; msgs.push({ role: "agent", text: r.reply });
    console.log(">", t, "\n  ", r.reply);
  }
})().catch((e) => { console.error("FALLO", e); process.exit(1); });
