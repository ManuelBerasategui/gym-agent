"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import css from "./DeveloperReset.module.css";

const CONFIRM_WORD = "REINICIAR";

/** Herramienta de QA, visible solo cuando el servidor autoriza la cuenta desarrolladora. */
export default function DeveloperReset() {
  const [developer, setDeveloper] = useState(false);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const check = async (hasSession: boolean) => {
      if (!hasSession) { if (active) setDeveloper(false); return; }
      try {
        const { data, error } = await supabase.functions.invoke("developer-reset", { body: { action: "check" } });
        if (active) setDeveloper(!error && data?.developer === true);
      } catch { if (active) setDeveloper(false); }
    };
    void supabase.auth.getSession().then(({ data }) => check(Boolean(data.session?.access_token)));
    const { data } = supabase.auth.onAuthStateChange((_event, session) => { void check(Boolean(session?.access_token)); });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, []);

  if (!developer) return null;

  async function reset() {
    setBusy(true); setError(""); setMessage("");
    try {
      const { data: auth } = await supabase.auth.getSession();
      if (!auth.session?.access_token) throw new Error("La sesión venció. Volvé a ingresar y probá de nuevo.");
      const { data, error: resetError } = await supabase.functions.invoke("developer-reset", { body: { action: "reset" } });
      if (resetError || !data?.ok) throw new Error(data?.error ?? resetError?.message ?? "No se pudo completar el reinicio.");

      for (const key of Object.keys(window.localStorage)) {
        if (key.startsWith("gym-agent-coach-v1:") || key.startsWith("gym-agent-rest-") || key === "gym-agent-onboarding-v1" || key === "gym-agent-tour-v1" || key === "gym-agent-push-active" || key === "gym-agent-account-link-pending-v1") {
          window.localStorage.removeItem(key);
        }
      }
      setMessage("Datos de prueba borrados. Volviendo al inicio de la experiencia…");
      window.setTimeout(() => { window.history.replaceState(null, "", "/?reset=1"); window.location.reload(); }, 700);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No pude reiniciar los datos.");
      setBusy(false);
    }
  }

  return <section className={css.card} aria-label="Herramientas de desarrollador">
    <p className="section-kicker">DESARROLLO</p>
    <h2>Probar desde cero</h2>
    <p>Reinicia el perfil, las rutinas, los entrenamientos, las comidas, las preferencias y la conversación. Conserva el acceso a tu cuenta.</p>
    {!open ? <button className={css.open} type="button" onClick={() => setOpen(true)}>Reiniciar mis datos de prueba</button> : <>
      <label className={css.confirm}>Escribí <strong>{CONFIRM_WORD}</strong> para confirmar
        <input value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" />
      </label>
      <div className={css.actions}>
        <button type="button" className={css.cancel} disabled={busy} onClick={() => { setOpen(false); setTyped(""); setError(""); }}>Cancelar</button>
        <button type="button" className={css.danger} disabled={busy || typed.trim() !== CONFIRM_WORD} onClick={() => void reset()}>{busy ? "Borrando…" : "Borrar y empezar de nuevo"}</button>
      </div>
    </>}
    {message && <p className={css.success} role="status">{message}</p>}
    {error && <p className={css.error} role="alert">{error}</p>}
  </section>;
}
