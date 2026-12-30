"use client";

import { useState } from "react";
import { exerciseVideo } from "@/lib/exercise-videos";
import { MAIN_BLOCK, setPlanWeight, type GymPlan } from "@/lib/gym-plan";
import { dayOf, argDate, DAY_NAMES } from "@/lib/schedule-model";
import type { RoutineItem, TemplateKey } from "@/types/gym";
import ExerciseVideo from "./ExerciseVideo";
import css from "./GymPlan.module.css";

const Play = () => <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="m10 8 6 4-6 4Z" /></svg>;
const kilos = (n: number) => `${String(n).replace(".", ",")} kg`;

/** La rutina del gimnasio como la ve el socio: plan arriba, un número por día y los ejercicios por bloque. */
export default function GymPlanScreen({ plan, onTrain, onEdit }: { plan: GymPlan; onTrain: (key: TemplateKey) => Promise<void>; onEdit: () => void }) {
  const [days, setDays] = useState(plan.days);
  const [at, setAt] = useState(() => Math.max(0, plan.days.findIndex((d) => d.days.includes(dayOf(argDate())))));
  const [clip, setClip] = useState<{ name: string; id: string } | null>(null);
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const day = days[at];
  const blocks = [...new Set(day.items.map((i) => i.gym?.block ?? MAIN_BLOCK))];

  async function run(work: () => Promise<void>) {
    setBusy(true); setError("");
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo. Probá de nuevo."); } finally { setBusy(false); }
  }
  const saveWeight = (item: RoutineItem) => run(async () => {
    const items = await setPlanWeight(day, item.exerciseId, editing!.value.trim() ? Number(editing!.value.replace(",", ".")) : NaN);
    setDays((all) => all.map((d) => d.key === day.key ? { ...d, items } : d)); setEditing(null);
  });

  return <section className={css.plan}>
    <header><h2>{plan.name}</h2><span>{plan.goal}</span></header>
    <div className={css.tabs} role="group" aria-label="Día del plan">{days.map((d, i) => <button key={d.key} aria-pressed={i === at} aria-label={`Día ${i + 1}: ${d.title}`} onClick={() => { setAt(i); setEditing(null); setError(""); }}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8v3H8zM8 5H5v16h14V5h-3M8.5 11h7M8.5 14h7M8.5 17h4" /></svg>{i + 1}</button>)}</div>
    <div className={css.title}><h3>{day.title}</h3><p>{day.days.length ? day.days.map((d) => DAY_NAMES[d]).join(", ") : "Sin día fijo"}</p></div>

    {blocks.map((block) => { const items = day.items.filter((i) => (i.gym?.block ?? MAIN_BLOCK) === block); return <section key={block} className={css.block} data-final={block !== MAIN_BLOCK || undefined}>
      <h4>{block}<b>{items.length}</b></h4>
      {items.map((item) => { const name = item.gym?.label ?? item.name, video = exerciseVideo(item.name), weight = item.weightKg || plan.last.get(item.exerciseId) || 0; return <article key={item.exerciseId}>
        <div className={css.name}><strong>{name}</strong>{video && <button onClick={() => setClip({ name, id: video })} aria-label={`Ver cómo se hace ${name}`}><Play /></button>}</div>
        <dl>
          <div><dt>Series</dt><dd>{item.sets}</dd></div>
          <div><dt>Reps</dt><dd>{item.reps}</dd></div>
          <div><dt>Peso</dt><dd>{item.modality === "calisthenics" ? "Corporal" : <button onClick={() => { setError(""); setEditing({ id: item.exerciseId, value: weight ? String(weight).replace(".", ",") : "" }); }} aria-label={`Cambiar peso de ${name}`}>{kilos(weight)}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 20 1-5L16 4l4 4L9 19Z" /></svg></button>}</dd></div>
        </dl>
        {editing?.id === item.exerciseId && <form onSubmit={(e) => { e.preventDefault(); void saveWeight(item); }}>
          <label>Peso en kg<input autoFocus inputMode="decimal" value={editing.value} onChange={(e) => setEditing({ ...editing, value: e.target.value })} /></label>
          <button className="button button-primary" disabled={busy}>Guardar</button>
        </form>}
      </article>; })}
    </section>; })}

    {error && <p className="inline-error" role="alert">{error}</p>}
    <button className="button button-primary full-button" disabled={busy} onClick={() => void run(() => onTrain(day.key))}>{busy ? "Un segundo…" : "Entrenar este día"}</button>
    <button className={css.edit} onClick={onEdit}>Cambiar ejercicios o días</button>
    {clip && <ExerciseVideo name={clip.name} clip={clip.id} onClose={() => setClip(null)} />}
  </section>;
}
