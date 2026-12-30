import { EMPTY_CHAT } from "@/types/gym";
import type { ChatMessage, ChatState } from "@/types/gym";

/** Una sola conversación con el coach, se abra desde donde se abra. Dura lo que dura el día o el entrenamiento. */
type Conversation = { messages: ChatMessage[]; state: ChatState; date: string };
const KEY = "gym-agent-coach-v2:";

export function loadConversation(userId: string, date: string): Conversation {
  const empty: Conversation = { messages: [], state: EMPTY_CHAT, date };
  try {
    // Las versiones anteriores guardaban una conversación por pantalla y no las borraban nunca.
    for (const key of Object.keys(window.localStorage)) if (key.startsWith("gym-agent-coach-v1")) window.localStorage.removeItem(key);
    const saved = JSON.parse(window.localStorage.getItem(KEY + userId) ?? "null") as Conversation | null;
    return saved && saved.date === date && Array.isArray(saved.messages) && saved.state ? saved : empty;
  } catch { return empty; }
}

export function saveConversation(userId: string, value: Conversation) {
  try { window.localStorage.setItem(KEY + userId, JSON.stringify({ ...value, messages: value.messages.slice(-80) })); } catch { /* El chat sigue aunque el celular no deje guardar. */ }
}

/** Al cerrar el entrenamiento, la próxima charla empieza de cero. */
export function clearConversation() {
  try { for (const key of Object.keys(window.localStorage)) if (key.startsWith(KEY)) window.localStorage.removeItem(key); } catch { /* sin acción */ }
}
