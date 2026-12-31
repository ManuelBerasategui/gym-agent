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

const isApple = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** Por qué no se pueden activar los avisos acá, en palabras simples. null = se puede. */
export function pushProblem(): string | null {
  if (!pushSupported()) return isApple()
    ? "En iPhone los avisos funcionan solo con la app agregada a la pantalla de inicio. En Safari tocá Compartir, “Agregar a inicio”, abrila desde ese ícono y activá los avisos ahí."
    : "Este navegador no permite avisos. Abrí la app desde Chrome.";
  if (Notification.permission === "denied") return isApple()
    ? "Los avisos están bloqueados. Activalos en Ajustes > Notificaciones > Gym Agent."
    : "Los avisos están bloqueados. Tocá el candado al lado de la dirección y permití las notificaciones.";
  return null;
}

/** El usuario los apagó a propósito: no se vuelven a activar solos. */
const turnedOff = () => { try { return window.localStorage.getItem(DEVICE_PUSH_KEY) === "0"; } catch { return false; } };

/** Al abrir la app: si ya dio permiso, este celular queda anotado de nuevo sin preguntar. */
export async function restoreDevicePush(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== "granted" || turnedOff()) return false;
  await enablePushNotifications();
  return true;
}

export function hasDevicePush() {
  try { return window.localStorage.getItem(DEVICE_PUSH_KEY) === "1"; } catch { return false; }
}

export async function enablePushNotifications(): Promise<void> {
  const problem = pushProblem();
  if (problem) throw new Error(problem);
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!key) throw new Error("Falta configurar las notificaciones de la app.");
  const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (permission !== "granted") throw new Error(pushProblem() ?? "Para avisarte necesito que aceptes las notificaciones.");

  await navigator.serviceWorker.register("/sw.js");
  // Recién instalado todavía no está activo, y suscribirse en ese momento falla.
  const registration = await navigator.serviceWorker.ready;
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
  try { window.localStorage.setItem(DEVICE_PUSH_KEY, "0"); } catch { /* sin acción */ }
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

/** Aviso en este celular con la app abierta. El del servidor usa el mismo nombre, así no quedan dos. */
export async function showRestDone(): Promise<void> {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const registration = await navigator.serviceWorker?.getRegistration();
  await registration?.showNotification("Descanso terminado", { body: "Te toca la próxima serie.", tag: "descanso", icon: "/icon-192.png", data: { url: "/?page=training" } });
}
