"use client";

import { useState } from "react";
import { accountError, register, signIn } from "@/lib/account";
import { supabase } from "@/lib/supabase";
import { testAccountRequested } from "@/lib/test-account";
import css from "./Register.module.css";

/** Primer paso: usuario, email y DNI. El DNI es la contraseña. */
export default function Register({ initialName, onCreated, onSignedIn }: { initialName: string; onCreated: (name: string) => void; onSignedIn: () => Promise<void> }) {
  const [mode, setMode] = useState<"new" | "sign-in">("new");
  const [name, setName] = useState(initialName);
  const [email, setEmail] = useState("");
  const [dni, setDni] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const fresh = mode === "new";
  const [testing] = useState(testAccountRequested);

  async function run(work: () => Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await work(); } catch (cause) { setError(accountError(cause)); } finally { setBusy(false); }
  }
  const submit = (event: React.FormEvent) => { event.preventDefault(); void run(async () => {
    if (!fresh) { await signIn(email, dni); await onSignedIn(); return; }
    if (!name.trim()) throw new Error("Elegí un nombre de usuario.");
    if (await register(name, email, dni, testing)) { onCreated(name.trim()); return; }
    setMode("sign-in"); setNotice("Te mandamos un email. Tocá el enlace para confirmarlo y después entrá acá con tu DNI.");
  }); };
  const forgot = () => void run(async () => {
    if (!email.trim()) throw new Error("Escribí tu email primero.");
    const { error: failed } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin });
    if (failed) throw failed;
    setNotice("Te mandamos un enlace para cambiar la contraseña.");
  });

  return <main className="phone-app survey-app">
    <header className="app-header"><span className="wordmark">COACH</span></header>
    <section className="survey-content"><h1>{fresh ? testing ? "Creá tu cuenta de pruebas" : "Creá tu cuenta" : "Entrá a tu cuenta"}</h1>
      <form className={css.form} onSubmit={submit} noValidate>
        {fresh && <label>Nombre de usuario<input value={name} maxLength={40} autoComplete="nickname" placeholder="El que quieras" onChange={(e) => setName(e.target.value)} /></label>}
        <label>Email<input type="email" inputMode="email" autoComplete="email" autoCapitalize="none" value={email} placeholder="vos@correo.com" onChange={(e) => setEmail(e.target.value)} /></label>
        <label>{fresh && testing ? "Contraseña" : "DNI"}<input type="password" inputMode={fresh ? "numeric" : undefined} autoComplete={fresh ? "new-password" : "current-password"} value={dni} placeholder={fresh ? testing ? "8 números" : "Sin puntos" : "Tu DNI, o la clave que elegiste"} onChange={(e) => setDni(e.target.value)} /></label>
        {fresh && <p className={css.hint}>{testing ? "Inventá 8 números y anotalos: no uses tu DNI ni el email de tu cuenta de verdad." : "Tu DNI es tu contraseña. Después podés cambiarla desde tu perfil."}</p>}
        {notice && <p className={css.notice} role="status">{notice}</p>}
        {error && <p className="inline-error" role="alert">{error}</p>}
        <button className="button button-primary full-button" disabled={busy}>{busy ? "Un segundo…" : fresh ? "Crear cuenta" : "Entrar"}</button>
      </form>
      <button className={css.link} disabled={busy} onClick={() => { setMode(fresh ? "sign-in" : "new"); setError(""); setNotice(""); }}>{fresh ? "Ya tengo una cuenta" : "Crear una cuenta nueva"}</button>
      {!fresh && <button className={css.link} disabled={busy} onClick={forgot}>Olvidé mi contraseña</button>}
    </section>
  </main>;
}
