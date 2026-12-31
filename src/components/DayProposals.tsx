"use client";
import { useState } from "react";
import { acceptedToday, toggleAccepted, type DayProposals as Proposals } from "@/lib/day-plan";
import Sheet from "./Sheet";
import css from "./Sheet.module.css";

/** Aviso al entrar: primero pregunta si las quiere ver; después las lista y cada una se suma o no. */
export default function DayProposals({ proposals, listed, onClose }: { proposals: Proposals; /** Entró a verlas a propósito: va directo a la lista. */ listed: boolean; onClose: () => void }) {
  const [showing, setShowing] = useState(listed);
  const [accepted, setAccepted] = useState(() => acceptedToday().map((p) => p.exerciseId));
  const count = proposals.items.length;
  if (!showing) return <Sheet title={count === 1 ? "Tengo una propuesta para hoy" : `Tengo ${count} propuestas para hoy`} onClose={onClose}>
    <p className={css.copy}>Miré lo que venís haciendo y hay {count === 1 ? "un ejercicio donde podés" : "ejercicios donde podés"} avanzar un poco. ¿{count === 1 ? "La querés" : "Las querés"} ver?</p>
    <div className={css.actions}>
      <button type="button" className="button button-primary full-button" onClick={() => setShowing(true)}>{count === 1 ? "Ver propuesta" : "Ver propuestas"}</button>
      <button type="button" className={css.later} onClick={onClose}>Ahora no</button>
    </div>
  </Sheet>;
  return <Sheet title="Propuestas para hoy" onClose={onClose}>
    {proposals.from === "usual" && <p className={css.copy}>Si hoy hacés alguno de estos ejercicios:</p>}
    {proposals.items.map((p) => { const on = accepted.includes(p.exerciseId); return <article className={css.proposal} key={p.exerciseId}>
      <strong>{p.message}</strong><p>{p.reason}</p>
      <button type="button" aria-pressed={on} className={on ? css.on : ""} onClick={() => setAccepted(toggleAccepted(p).map((x) => x.exerciseId))}>{on ? "Sumada para hoy ✓" : "Sumar a lo de hoy"}</button>
    </article>; })}
    <p className={css.copy}>Las que sumes aparecen en la serie que toca. Si te cuesta mantener la técnica, volvé al peso de siempre.</p>
    <button type="button" className="button button-primary full-button" onClick={onClose}>Listo</button>
  </Sheet>;
}
