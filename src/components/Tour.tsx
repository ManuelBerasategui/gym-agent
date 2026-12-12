"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import type { Features } from "./AppShell";
import css from "./Structure.module.css";

export const TOUR_KEY = "gym-agent-tour-v1";
type Step = { target: string; title: string; text: string };

function stepsFor(f: Features): Step[] {
  return [
    { target: "home", title: "Bienvenido a tu inicio", text: "Acá ves qué te toca hoy y arrancás el entrenamiento con un toque." },
    { target: "week", title: "Tu semana", text: f.calendar ? "Los días con tilde son los que ya entrenaste. Tocá la semana para ver el calendario." : "Los días con tilde son los que ya entrenaste." },
    ...(f.coach ? [{ target: "nav-coach", title: "Hablá con tu coach", text: "Contale qué hiciste, por voz o por escrito, y lo anota por vos. También te arma rutinas." }] : []),
    ...(f.food ? [{ target: "nav-food", title: "Comida", text: "Anotá qué comiste y te mostramos calorías y proteínas." }] : []),
    ...(f.history ? [{ target: "nav-history", title: "Tu progreso", text: "Gráficos de cómo venís: constancia, músculos y comida." }] : []),
    { target: "profile", title: "Tu perfil", text: "Desde acá cambiás tus datos y activás más funciones cuando quieras." },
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
    const r = [el, ...el.querySelectorAll("*")].map((n) => n.getBoundingClientRect()).filter((x) => x.width && x.height);
    const top = Math.min(...r.map((x) => x.top)), left = Math.min(...r.map((x) => x.left));
    setRect(new DOMRect(left, top, Math.max(...r.map((x) => x.right)) - left, Math.max(...r.map((x) => x.bottom)) - top));
  }, [step.target]);

  useLayoutEffect(() => { const id = requestAnimationFrame(measure); return () => cancelAnimationFrame(id); }, [measure]);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);

  const finish = () => { try { window.localStorage.setItem(TOUR_KEY, "1"); } catch { /* sigue igual */ } onDone(); };
  const last = index === steps.length - 1;
  const pad = 8;
  const below = !rect || rect.top < window.innerHeight / 2;

  return <div className={css.tour} role="dialog" aria-modal="true" aria-labelledby="tour-title">
    {rect ? <span className={css.tourRing} style={{ top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} /> : <span className={css.tourShade} />}
    <div className={css.tourCard} style={rect ? (below ? { top: Math.min(rect.bottom + pad + 14, window.innerHeight - 240) } : { bottom: window.innerHeight - rect.top + pad + 14 }) : { top: "35%" }}>
      <div className={css.tourDots} aria-label={`Paso ${index + 1} de ${steps.length}`}>{steps.map((_, i) => <i key={i} className={i === index ? css.tourDotOn : ""} />)}</div>
      <h2 id="tour-title">{step.title}</h2>
      <p>{step.text}</p>
      <div>
        {!last && <button className={css.tourSkip} onClick={finish}>Saltear</button>}
        <button className={css.tourNext} onClick={() => (last ? finish() : setIndex((i) => i + 1))}>{last ? "Empezar" : "Siguiente"}</button>
      </div>
    </div>
  </div>;
}
