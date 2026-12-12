import { supabase } from "@/lib/supabase";
import { ensureAuth } from "@/lib/gym";

const DEVICE_PUSH_KEY = "gym-agent-push-active";

function applicationServerKey(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const raw = window.atob(padded);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

export function pushSupported() {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export function hasDevicePush() {
  try { return window.localStorage.getItem(DEVICE_PUSH_KEY) === "1"; } catch { return false; }
}

export async function enablePushNotifications(): Promise<void> {
  if (!pushSupported()) throw new Error("Este navegador no permite notificaciones en segundo plano.");
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!key) throw new Error("Falta configurar las notificaciones de la app.");
  const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Necesito permiso para mandarte avisos de entrenamiento.");

  const registration = await navigator.serviceWorker.register("/sw.js");
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey(key) as BufferSource });
  const userId = await ensureAuth();
  const serialized = subscription.toJSON();
  const { error } = await supabase.from("push_subscriptions").upsert({ user_id: userId, endpoint: subscription.endpoint, subscription: serialized }, { onConflict: "endpoint" });
  if (error) throw new Error(error.message);
  try { window.localStorage.setItem(DEVICE_PUSH_KEY, "1"); } catch { /* La suscripción sigue activa aunque el storage local no esté disponible. */ }
}

export async function disablePushNotifications(): Promise<void> {
  if (!pushSupported()) return;
  const registration = await navigator.serviceWorker.getRegistration("/");
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription) {
    await supabase.from("push_subscriptions").delete().eq("endpoint", subscription.endpoint);
    await subscription.unsubscribe();
  }
  try { window.localStorage.removeItem(DEVICE_PUSH_KEY); } catch { /* sin acción */ }
}

export async function scheduleRestNotification(sessionId: string, dueAt: number): Promise<void> {
  if (!hasDevicePush()) return;
  const userId = await ensureAuth();
  const { error } = await supabase.from("rest_timer_notifications").upsert({ user_id: userId, session_id: sessionId, due_at: new Date(dueAt).toISOString() }, { onConflict: "user_id,session_id" });
  if (error) console.error("No se pudo programar la notificación del descanso", error.message);
}

export async function cancelRestNotification(sessionId: string): Promise<void> {
  const { error } = await supabase.from("rest_timer_notifications").delete().eq("session_id", sessionId);
  if (error) console.error("No se pudo cancelar la notificación del descanso", error.message);
}
