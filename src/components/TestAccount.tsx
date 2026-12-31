"use client";
import { useEffect, useState } from "react";
import { sendProposalPush } from "@/lib/push";
import { HISTORY_DAYS, hasTraining, isTestAccount, loadTestHistory } from "@/lib/test-account";
import css from "./RestBar.module.css";

/** Herramientas de la cuenta de pruebas, dentro del perfil. En las demás cuentas no se dibuja nada. */
export default function TestAccount({ onEnable }: { onEnable: () => Promise<string | null> }) {
  const [on, setOn] = useState(false), [sure, setSure] = useState(false), [busy, setBusy] = useState(false), [note, setNote] = useState("");
  useEffect(() => { let alive = true; void isTestAccount().then((x) => { if (alive) setOn(x); }).catch(() => undefined); return () => { alive = false; }; }, []);
  if (!on) return null;
  const run = (work: () => Promise<string | null>) => { setBusy(true); void work().catch((cause: unknown) => cause instanceof Error ? cause.message : "No se pudo. Probá de nuevo.").then((text) => { if (text !== null) { setNote(text); setBusy(false); } }); };
  const load = () => run(async () => {
    if (!sure && await hasTraining()) { setSure(true); return "Esto borra lo que haya en esta cuenta de pruebas y la deja como nueva. ¿Seguimos?"; }
    setNote(`Cargando ${HISTORY_DAYS} días. Tarda unos segundos…`);
    await loadTestHistory(); window.location.replace("/"); return null;
  });
  return <section className={css.test} aria-label="Cuenta de pruebas">
    <p><strong>Cuenta de pruebas.</strong> Todo lo que hagas acá es de mentira.</p>
    {note && <p role="status">{note}</p>}
    <button type="button" disabled={busy} onClick={load}>{busy ? "Un segundo…" : sure ? "Sí, borrar y cargar" : `Cargar ${HISTORY_DAYS} días de entrenamiento`}</button>
    {sure && !busy && <button type="button" onClick={() => { setSure(false); setNote(""); }}>Cancelar</button>}
    <button type="button" disabled={busy} onClick={() => window.location.assign("/?page=gym")}>Ver el panel del dueño del gimnasio</button>
    <button type="button" disabled={busy} onClick={() => run(async () => {
      const problem = await onEnable();
      if (problem) return problem;
      setNote("Bloqueá la pantalla ahora: llega en unos 5 segundos.");
      return sendProposalPush();
    })}>Mandarme el aviso del día</button>
  </section>;
}
