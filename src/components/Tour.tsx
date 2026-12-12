"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import type { Features } from "./AppShell";
import css from "./Structure.module.css";

export const TOUR_KEY = "gym-agent-tour-v1";
type Step = { target: string; title: string; text: string };

function stepsFor(f: Features): Step[] {
  return [
    { target: "home", title: "Este es tu inicio", text: "Cada día te decimos qué toca y lo arrancás con un solo botón." },
    { target: "week", title: "Tu semana", text: f.calendar ? "Qué entrenaste y qué te falta. Tocala para ver el calendario completo." : "Qué entrenaste y qué te falta esta semana." },
    ...(f.coach ? [{ target: "nav-coach", title: "Tu coach", text: "Contale qué hiciste, hablando o escribiendo, y él lo anota. También te arma rutinas." }] : []),
    ...(f.food ? [{ target: "nav-food", title: "Comida", text: "Escribí qué comiste y te estimamos calorías y proteínas." }] : []),
    ...(f.history ? [{ target: "nav-history", title: "Historial", text: "Cómo venís: constancia, músculos trabajados y comida." }] : []),
    { target: "profile", title: "Tus preferencias", text: "Acá vas a poder cambiar tus preferencias, si querés ver más funciones o cambiar tu plan." },
  ];
}

/** Mini recorrido después de la encuesta: resalta cada parte de la app y explica para qué sirve. */
export default function Tour({ features, onDone }: { features: Features; onDone: () => void }) {
  const steps = stepsFor(features);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const step = steps[index];

  const measure = useCallback(() => {
    const el = document.querySelector(`[data-tour="${step.target}"]`);
    if (!el) { setRect(null); return; }
    el.scrollIntoView({ block: "nearest" });
    setRect(el.getBoundingClientRect());
  }, [step.target]);

  useLayoutEffect(() => { const id = requestAnimationFrame(measure); return () => cancelAnimationFrame(id); }, [measure]);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);

  const finish = () => { try { window.localStorage.setItem(TOUR_KEY, "1"); } catch { /* sigue igual */ } onDone(); };
  const last = index === steps.length - 1;
  const pad = 6;
  const below = !rect || rect.top < window.innerHeight / 2;

  return <div className={css.tour} role="dialog" aria-modal="true" aria-labelledby="tour-title">
    {rect ? <span className={css.tourRing} style={{ top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} /> : <span className={css.tourShade} />}
    <div className={css.tourCard} style={rect ? (below ? { top: Math.min(rect.bottom + 16, window.innerHeight - 220) } : { bottom: window.innerHeight - rect.top + 16 }) : { top: "35%" }}>
      <small>{index + 1} de {steps.length}</small>
      <h2 id="tour-title">{step.title}</h2>
      <p>{step.text}</p>
      <div>
        {!last && <button className={css.tourSkip} onClick={finish}>Saltear</button>}
        <button className="button button-primary" onClick={() => (last ? finish() : setIndex((i) => i + 1))}>{last ? "Empezar" : "Siguiente"}</button>
      </div>
    </div>
  </div>;
}
