import { supabase } from "@/lib/supabase";
import { releaseDevicePush } from "@/lib/push";

/** El DNI puede venir con puntos o espacios. Una contraseña que no es solo números queda como está. */
export const secret = (value: string) => /^[\d.\s]+$/.test(value) ? value.replace(/\D/g, "") : value;
export const validDni = (value: string) => /^\d{7,8}$/.test(secret(value));
export function accountError(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : "No pudimos completar el acceso.", m = message.toLowerCase();
  if (m.includes("invalid login")) return "El email o el DNI no coinciden.";
  if (m.includes("not confirmed")) return "Primero confirmá tu email con el enlace que te mandamos.";
  if (m.includes("already") && m.includes("regist")) return "Ese email ya tiene cuenta. Tocá “Ya tengo una cuenta” para entrar.";
  if (m.includes("rate limit") || m.includes("sending")) return "No pudimos mandarte el email de confirmación. Probá de nuevo en un rato.";
  if (m.includes("validate email") || (m.includes("email") && m.includes("invalid"))) return "Revisá el email.";
  if (m.includes("identity") || m.includes("manual")) return "Todavía no se puede crear la cuenta desde acá. Avisale a Manuel.";
  if (m.includes("fetch") || m.includes("network")) return "No hay conexión. Probá de nuevo.";
  return message;
}

/** ¿Este celular ya entró con una cuenta? (los usuarios anónimos no cuentan) */
export async function hasAccount(): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  return Boolean(data.session && !data.session.user.is_anonymous);
}

/** Nombre elegido al crear la cuenta. Viaja con la cuenta: sigue ahí aunque entre después o desde otro celular. */
export async function accountName(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;
  return user && !user.is_anonymous ? String(user.user_metadata?.name ?? "").trim().slice(0, 40) : "";
}

/** Crea la cuenta. Devuelve false si falta confirmar el email. Si ya venía usando la app sin cuenta, conserva lo cargado. */
export async function register(name: string, email: string, dni: string, tester = false): Promise<boolean> {
  if (!email.trim()) throw new Error("Escribí tu email.");
  if (!validDni(dni)) throw new Error("Revisá el DNI: tiene que tener 7 u 8 números.");
  const mail = email.trim().toLowerCase(), password = secret(dni), emailRedirectTo = window.location.origin, profile = { name: name.trim().slice(0, 40), ...(tester ? { tester: true } : {}) };
  const { data: now } = await supabase.auth.getSession();
  if (now.session?.user.is_anonymous) {
    const { data, error } = await supabase.auth.updateUser({ email: mail, password, data: profile }, { emailRedirectTo });
    if (error) throw error;
    return data.user?.email?.toLowerCase() === mail;
  }
  const { data, error } = await supabase.auth.signUp({ email: mail, password, options: { emailRedirectTo, data: profile } });
  if (error) throw error;
  // Con confirmación por email, Supabase no avisa que ya existe: devuelve un usuario sin identidades.
  if (!data.session && data.user?.identities?.length === 0) throw new Error("User already registered");
  return Boolean(data.session);
}

export async function signIn(email: string, password: string): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: secret(password) });
  if (error) throw error;
}

/** Cierra la sesión y deja el celular como nuevo: el próximo que entre no ve nada de esta cuenta. */
export async function signOut(): Promise<void> {
  await releaseDevicePush().catch(() => undefined);
  await supabase.auth.signOut({ scope: "local" });
  const tour = window.localStorage.getItem("gym-agent-tour-v1");
  for (const key of Object.keys(window.localStorage)) if (key.startsWith("gym-agent-")) window.localStorage.removeItem(key);
  if (tour) window.localStorage.setItem("gym-agent-tour-v1", tour);
}
