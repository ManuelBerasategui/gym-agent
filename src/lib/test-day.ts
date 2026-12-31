// Modo de prueba: vivir "mañana" con la cuenta propia y después dejar todo como estaba.
import { dayOffset, readTestDay, realDate, writeTestDay } from "@/lib/clock";
import { clearConversation } from "@/lib/chat-store";
import { ensureAuth } from "@/lib/gym";
import { argDate, shiftDate } from "@/lib/schedule-model";
import { supabase } from "@/lib/supabase";

type Backup = { prefs: Record<string, unknown> | null; routines: Record<string, unknown>[] };
const fail = (error: { message: string } | null) => { if (error) throw new Error(error.message); };

export async function nextTestDay(): Promise<void> {
  const userId = await ensureAuth(), current = readTestDay();
  let backup = dayOffset() && current?.userId === userId ? current.backup : undefined;
  if (!backup) {
    const [prefs, routines] = await Promise.all([
      supabase.from("user_prefs").select("*").eq("user_id", userId).maybeSingle(),
      supabase.from("user_routines").select("*").eq("user_id", userId),
    ]);
    fail(prefs.error); fail(routines.error);
    backup = { prefs: prefs.data, routines: routines.data ?? [] } satisfies Backup;
  }
  writeTestDay({ date: shiftDate(argDate(), 1), backup, userId });
  clearConversation();
}

/** Vuelve a hoy: borra lo que quedó con fecha futura (solo lo crea esta prueba) y repone el plan y las rutinas. */
export async function endTestDay(): Promise<void> {
  const test = readTestDay(), userId = await ensureAuth(), today = realDate();
  if (test?.userId && test.userId !== userId) throw new Error("La prueba se empezó con otra cuenta. Entrá con esa para volver a hoy.");
  const backup = test?.backup as Backup | undefined;
  if (backup) {
    fail((await supabase.from("sessions").delete().eq("user_id", userId).gt("session_date", today)).error);
    fail((await supabase.from("food_meals").delete().eq("user_id", userId).gt("food_date", today)).error);
    if (backup.prefs) fail((await supabase.from("user_prefs").upsert(backup.prefs)).error);
    if (backup.routines.length) fail((await supabase.from("user_routines").upsert(backup.routines)).error);
    const keys = backup.routines.map((r) => String(r.key)), { data, error } = await supabase.from("user_routines").select("key").eq("user_id", userId);
    fail(error);
    const added = (data ?? []).map((r) => r.key as string).filter((key) => !keys.includes(key));
    if (added.length) fail((await supabase.from("user_routines").delete().eq("user_id", userId).in("key", added)).error);
  }
  writeTestDay(null);
  clearConversation();
}
