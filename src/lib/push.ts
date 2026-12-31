import { supabase } from "@/lib/supabase";
import { nowDate } from "@/lib/clock";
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

/** Abierta desde el ícono, no dentro del navegador. */
export const isInstalled = () => typeof window !== "undefined"
  && ((navigator as { standalone?: boolean }).standalone === true || window.matchMedia("(display-mode: standalone)").matches);

/** Por qué no se pueden activar los avisos en un iPhone. */
export function appleProblem(userAgent: string, installed: boolean): string {
  const [, major, minor] = /OS (\d+)_(\d+)/.exec(userAgent) ?? [];
  if (major && (Number(major) < 16 || (Number(major) === 16 && Number(minor) < 4)))
    return `Tu iPhone tiene iOS ${major}.${minor} y los avisos necesitan 16.4 o más nuevo. Actualizalo en Ajustes > General.`;
  if (installed) return "Abriste la app desde el ícono, pero el iPhone no habilita los avisos. Borrá el ícono, agregalo de nuevo desde Safari y probá otra vez.";
  return "Ahora la app está abierta en el navegador, y ahí el iPhone no permite avisos. Abrila desde el ícono. Si el ícono también abre el navegador, borralo y agregalo de nuevo desde Safari con “Abrir como app web” prendido.";
}

/** Por qué no se pueden activar los avisos acá, en palabras simples. null = se puede. */
export function pushProblem(): string | null {
  if (!pushSupported()) return isApple() ? appleProblem(navigator.userAgent, isInstalled())
    : "Este navegador no permite avisos. Abrí la app desde Chrome.";
  if (Notification.permission === "denied") return isApple()
    ? "Los avisos están bloqueados. Activalos en Ajustes > Notificaciones > Coach."
    : "Los avisos están bloqueados. Tocá el candado al lado de la dirección y permití las notificaciones.";
  return null;
}

/** Qué contarle al usuario según lo que respondió el envío de prueba. */
export function testPushMessage(result: { devices: number; sent: number; failed: number[] }): string {
  if (!result.devices) return "Este celular no quedó registrado. Apagá y prendé “Avisos en este celular”.";
  if (result.sent) return "Enviado. Si no lo ves, revisá en Ajustes que la app tenga permitidas las notificaciones y que no esté activo No molestar.";
  if (result.failed.every((status) => status === 404 || status === 410)) return "El registro de este celular venció. Apagá y prendé “Avisos en este celular”.";
  return `El aviso no salió (error ${result.failed[0]}). Mandame una captura de esto.`;
}

/** Pide un aviso de verdad, por el mismo camino que el del descanso. */
export const sendTestPush = () => requestPush("push-worker?test=1");
/** El aviso del entrenamiento que saldría hoy (o en el día simulado), sin esperar la hora elegida. */
export const sendProposalPush = () => requestPush(`push-worker?test=daily&date=${nowDate().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" })}`);
async function requestPush(path: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke(path, { body: {} });
  if (error) throw new Error("No pude pedir el aviso de prueba. Revisá la conexión y probá de nuevo.");
  return testPushMessage(data as { devices: number; sent: number; failed: number[] });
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
  const save = (s: PushSubscription) => supabase.from("push_subscriptions").upsert({ user_id: userId, endpoint: s.endpoint, subscription: s.toJSON() }, { onConflict: "endpoint" });
  let { error } = await save(subscription);
  // El celular quedó anotado a nombre de otra cuenta: se pide un registro nuevo para esta.
  if (error?.code === "42501") {
    await subscription.unsubscribe();
    ({ error } = await save(await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey(key) as BufferSource })));
  }
  if (error) throw new Error(error.message);
  try { window.localStorage.setItem(DEVICE_PUSH_KEY, "1"); } catch { /* La suscripción sigue activa aunque el storage local no esté disponible. */ }
}

/** Al cerrar sesión: esta cuenta deja de avisar en este celular. El permiso queda dado para la próxima. */
export async function releaseDevicePush(): Promise<void> {
  if (!pushSupported()) return;
  const subscription = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
  if (subscription) await supabase.from("push_subscriptions").delete().eq("endpoint", subscription.endpoint);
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
