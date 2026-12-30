"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import styles from "./AccountAccess.module.css";

const PENDING_LINK_KEY = "gym-agent-account-link-pending-v1";

/** El DNI puede venir con puntos o espacios. Una contraseña que no es solo números queda como está. */
const secret = (value: string) => /^[\d.\s]+$/.test(value) ? value.replace(/\D/g, "") : value;
function plainError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("invalid login")) return "El email o el DNI no coinciden.";
  if (m.includes("already") && m.includes("regist")) return "Ese email ya tiene cuenta. Tocá “Ya tengo una cuenta” para entrar.";
  if (m.includes("identity") || m.includes("manual")) return "Todavía no se puede crear la cuenta desde acá. Avisale a Manuel.";
  return message;
}

type AuthUser = {
  email?: string;
  is_anonymous?: boolean;
  email_confirmed_at?: string;
};

/** Crea una cuenta vinculando el usuario anónimo actual, para conservar su historial. */
export default function AccountAccess() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ready, setReady] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"account" | "sign-in" | "new-password">("account");
  const [pendingLink, setPendingLink] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void supabase.auth.getUser().then(({ data }) => {
      if (!active) return;
      setUser(data.user as AuthUser | null);
      setPendingLink(window.localStorage.getItem(PENDING_LINK_KEY) === "1");
      if (window.location.hash.includes("type=recovery") || new URLSearchParams(window.location.search).get("type") === "recovery") setMode("new-password");
      setReady(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "PASSWORD_RECOVERY") setMode("new-password");
      setUser(session?.user as AuthUser | null);
      setReady(true);
    });
    return () => { active = false; listener.subscription.unsubscribe(); };
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      if (mode === "account" && !pendingLink && !/^\d{7,8}$/.test(secret(password))) throw new Error("Revisá el DNI: tiene que tener 7 u 8 números.");
      if (mode === "new-password") {
        const { error: passwordError } = await supabase.auth.updateUser({ password });
        if (passwordError) throw passwordError;
        setPassword(""); setMode("account"); setNotice("Contraseña actualizada. Ya podés seguir usando la app.");
      } else if (pendingLink && user && !user.is_anonymous && user.email_confirmed_at) {
        const { error: passwordError } = await supabase.auth.updateUser({ password: secret(password) });
        if (passwordError) throw passwordError;
        window.localStorage.removeItem(PENDING_LINK_KEY);
        setPendingLink(false); setPassword("");
        setNotice("Listo. Tu cuenta quedó guardada.");
      } else if (mode === "account") {
        // Email y contraseña juntos: si Supabase no pide confirmar el email, la cuenta queda lista al instante.
        const { data, error: linkError } = await supabase.auth.updateUser(
          { email: email.trim(), password: secret(password) },
          { emailRedirectTo: window.location.origin },
        );
        if (linkError) throw linkError;
        if (data.user?.email?.toLowerCase() === email.trim().toLowerCase()) {
          setUser(data.user as AuthUser); setPassword("");
          setNotice("Listo, tu cuenta quedó creada. Este celular te va a recordar.");
          return;
        }
        window.localStorage.setItem(PENDING_LINK_KEY, "1");
        setPendingLink(true);
        if (data.user) setUser(data.user as AuthUser);
        setNotice("Te mandamos un enlace para confirmar tu email. Abrilo desde este mismo celular; después volvé acá y poné tu DNI.");
      } else if (mode === "sign-in") {
        const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password: secret(password) });
        if (signInError) throw signInError;
        window.location.reload();
      }
    } catch (cause) {
      setError(plainError(cause instanceof Error ? cause.message : "No pudimos completar el acceso."));
    } finally { setBusy(false); }
  }

  async function resetPassword() {
    setBusy(true); setError(""); setNotice("");
    try {
      if (!email.trim()) throw new Error("Escribí tu email primero.");
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin });
      if (resetError) throw resetError;
      setNotice("Te mandamos un enlace para cambiar la contraseña.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No pudimos enviar el enlace."); }
    finally { setBusy(false); }
  }

  if (!ready) return <section className={styles.card}><p className={styles.muted}>Revisando tu cuenta…</p></section>;

  if (user && !user.is_anonymous && !pendingLink && mode !== "new-password") return <section className={styles.card} aria-label="Cuenta">
    <div className={styles.heading}><span className={styles.icon} aria-hidden><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg></span><div><h2>Tu cuenta</h2><p>Tu progreso queda guardado.</p></div></div>
    <p className={styles.email}>{user.email}</p>
    <p className={styles.muted}>La sesión queda abierta en este celular.</p>
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    <button className={styles.secondary} disabled={busy} onClick={() => { setMode("new-password"); setPassword(""); setError(""); setNotice(""); }}>Cambiar contraseña</button>
    <button className={styles.secondary} disabled={busy} onClick={async () => { await supabase.auth.signOut(); window.location.reload(); }}>Cerrar sesión</button>
  </section>;

  const needsPassword = mode === "new-password" || (pendingLink && user && !user.is_anonymous && Boolean(user.email_confirmed_at));
  return <section className={styles.card} aria-label="Crear cuenta o ingresar">
    <div className={styles.heading}><span className={styles.icon} aria-hidden><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 18a4.5 4.5 0 0 1-.5-8.97A6 6 0 0 1 18 8.5a4.5 4.5 0 0 1-.5 9.5H7z" /><path d="M12 15V10M9.5 12.5 12 10l2.5 2.5" /></svg></span><div><h2>{needsPassword ? "Elegí tu contraseña" : mode === "account" ? "Guardá tu progreso" : "Ya tengo una cuenta"}</h2><p>{needsPassword ? mode === "new-password" ? "Creá una clave nueva para volver a entrar." : "El email quedó confirmado. Tu contraseña es tu DNI." : "Tus entrenamientos quedan asociados a tu email."}</p></div></div>
    {pendingLink && !needsPassword && <p className={styles.notice}>Revisá tu email y confirmalo desde este celular. Después volvé acá.</p>}
    {!(pendingLink && !needsPassword) && <form className={styles.form} onSubmit={submit}>
      {!needsPassword && <label>Email<input type="email" autoComplete="email" inputMode="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="vos@correo.com" /></label>}
      {(mode === "sign-in" || mode === "account" || needsPassword) && <label>{mode === "new-password" ? "Contraseña nueva" : "DNI"}<input type="password" inputMode={mode === "account" ? "numeric" : undefined} autoComplete={needsPassword || mode === "account" ? "new-password" : "current-password"} minLength={6} required value={password} onChange={(event) => setPassword(event.target.value)} placeholder={mode === "new-password" ? "Al menos 6 caracteres" : mode === "sign-in" ? "Tu DNI, o la clave que elegiste" : "Tu DNI, sin puntos"} /></label>}
      <button className={styles.primary} disabled={busy}>{busy ? "Un segundo…" : needsPassword ? mode === "new-password" ? "Actualizar contraseña" : "Guardar contraseña" : mode === "account" ? "Crear cuenta" : "Ingresar"}</button>
      {mode === "new-password" && user?.email && !window.location.hash.includes("recovery") && <button type="button" className={styles.link} onClick={() => { setMode("account"); setError(""); }}>Volver</button>}
      {mode === "sign-in" && <button type="button" className={styles.link} disabled={busy} onClick={() => void resetPassword()}>Olvidé mi contraseña</button>}
    </form>}
    {!needsPassword && !(pendingLink && !needsPassword) && <button className={styles.link} onClick={() => { setMode(mode === "account" ? "sign-in" : "account"); setError(""); setNotice(""); }}>{mode === "account" ? "Ya tengo una cuenta" : "Crear una cuenta nueva"}</button>}
    {mode === "sign-in" && user?.is_anonymous && <p className={styles.warning}>Al ingresar a una cuenta existente, este historial anónimo de este celular no se combina automáticamente.</p>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {mode === "account" && <p className={styles.muted}>Tu cuenta conserva lo que ya cargaste. Entrás con tu email y tu DNI.</p>}
  </section>;
}
