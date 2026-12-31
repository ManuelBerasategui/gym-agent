// Día de la app. Siempre es el real, salvo en el modo de prueba (?dia=1), que deja simular otro día.
const KEY = "gym-agent-test-day";
export type TestDay = { /** Día simulado (YYYY-MM-DD). */ date: string; /** Copia del plan y las rutinas antes de probar. */ backup?: unknown; userId?: string };
const ymd = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
export const realDate = () => ymd(new Date());

export function readTestDay(): TestDay | null {
  try { const raw = globalThis.localStorage?.getItem(KEY); return raw ? JSON.parse(raw) as TestDay : null; } catch { return null; }
}
export function writeTestDay(value: TestDay | null): void {
  if (value) globalThis.localStorage?.setItem(KEY, JSON.stringify(value)); else globalThis.localStorage?.removeItem(KEY);
}
/** Cuántos días adelantada está la app. 0 en el uso normal. */
export function dayOffset(): number {
  const test = readTestDay();
  return test ? Math.max(0, Math.round((Date.parse(test.date) - Date.parse(realDate())) / 864e5)) || 0 : 0;
}
/** Para saber qué día es. Las duraciones y los relojes usan la hora real. */
export const nowDate = () => new Date(Date.now() + dayOffset() * 864e5);
/** La base pone sola la fecha de hoy; solo se manda cuando se está simulando otro día. */
export const sessionDay = (): { session_date?: string } => dayOffset() ? { session_date: ymd(nowDate()) } : {};
export const foodDay = (): { food_date?: string } => dayOffset() ? { food_date: ymd(nowDate()) } : {};

const MODE = "gym-agent-test-mode";
/** Se activa solo con el enlace ?dia=1, y queda en ese dispositivo. ?dia=0 lo apaga. */
export function testMode(): boolean {
  try {
    const asked = new URLSearchParams(window.location.search).get("dia");
    if (asked === "1") window.localStorage.setItem(MODE, "1");
    if (asked === "0" && !dayOffset()) window.localStorage.removeItem(MODE);
    return window.localStorage.getItem(MODE) === "1";
  } catch { return false; }
}
