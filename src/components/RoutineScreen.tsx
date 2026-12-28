"use client";

import { useEffect, useState } from "react";
import { getPrefs, setPrefs } from "@/lib/plan";
import { getRoutines, parseRoutine, routineLine, saveRoutine } from "@/lib/routines";
import type { DayKey, Routine, ScheduledRoutineItem, Session, TemplateKey, TrainingMode } from "@/types/gym";
import css from "./Structure.module.css";

const WEEK: [DayKey, string][] = [["mon", "L"], ["tue", "M"], ["wed", "M"], ["thu", "J"], ["fri", "V"], ["sat", "S"], ["sun", "D"]];
const toText = (r: Routine) => r.items.map((i) => i.modality === "cardio" ? `${i.name} ${i.reps} min` : `${i.name} ${i.sets}x${i.reps}${i.modality === "weights" && i.weightKg ? ` ${String(i.weightKg).replace(".", ",")} kg` : ""}`).join("\n");

/** Mi rutina: lo que hacés cada día, por escrito, como en el papel del gimnasio. Se edita escribiendo. */
export default function RoutineScreen({ onCoach, todaySession, allowedModes = ["weights"] }: { onCoach?: () => void; todaySession?: Session | null; allowedModes?: TrainingMode[] }) {
  const [routines, setRoutines] = useState<Routine[] | null>(null);
  const [plannedExtras, setPlannedExtras] = useState<Partial<Record<DayKey, ScheduledRoutineItem[]>>>({});
  const [editing, setEditing] = useState<TemplateKey | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void Promise.all([getRoutines(), getPrefs()]).then(([saved, prefs]) => { setRoutines(saved); setPlannedExtras(prefs.trainingExtraItems); })
      .catch(() => setError("No pudimos cargar tu rutina."));
  }, []);

  async function save(key: TemplateKey) {
    const items = parseRoutine(draft);
    if (!items.length) { setError("Escribí un ejercicio por línea, por ejemplo: Sentadilla 4x8 80 kg"); return; }
    setSaving(true); setError("");
    try {
      const r = await saveRoutine(key, items);
      setRoutines((all) => all?.map((x) => (x.key === key ? r : x)) ?? null); setEditing(null);
    } catch { setError("No se pudo guardar. Probá de nuevo."); } finally { setSaving(false); }
  }

  async function toggleDay(r: Routine, day: DayKey) {
    const on = r.days.includes(day);
    await setPrefs({ plan: { [day]: on ? null : r.key } as Partial<Record<DayKey, TemplateKey | null>> });
    setRoutines((all) => all?.map((x) => ({ ...x, days: x.key === r.key ? (on ? x.days.filter((d) => d !== day) : [...x.days, day]) : x.days.filter((d) => on || d !== day) })) ?? null);
  }

  const todayCard = todaySession && <article className={`${css.block} ${css.todayRoutine}`} aria-label="Rutina creada para hoy">
    <p className="section-kicker">RUTINA PARA HOY</p>
    <h2>{todaySession.title}</h2>
    <ol className={css.todayRoutineItems}>{todaySession.exercises.map((item) => <li key={item.id}>
      <strong>{item.exercise.name}</strong>
      <span>{item.exercise.modality === "cardio" ? `${item.targetReps} min` : item.exercise.modality === "calisthenics" ? `${item.targetSets} × ${item.targetReps} · peso corporal` : `${item.targetSets} × ${item.targetReps}${item.targetWeightKg > 0 ? ` · ${String(item.targetWeightKg).replace(".", ",")} kg` : ""}`}</span>
    </li>)}</ol>
  </article>;

  if (!routines) return <section className={css.routineList}>{todayCard}<p className={css.routineHint}>{error || "Cargando tus rutinas guardadas…"}</p></section>;
  const filtered = routines.map((routine) => ({ ...routine, items: routine.items.filter((item) => allowedModes.includes(item.modality ?? "weights")) })).filter((routine) => routine.items.length);
  const mine = filtered.filter((r) => (r.custom || r.days.length) && r.title !== todaySession?.title).sort((a, b) => Number(b.custom) - Number(a.custom));
  const others = filtered.filter((r) => !mine.includes(r));
  const extraCards = WEEK.flatMap(([day]) => {
    const items = plannedExtras[day];
    if (!items?.length) return [];
    const label = { mon: "Lunes", tue: "Martes", wed: "Miércoles", thu: "Jueves", fri: "Viernes", sat: "Sábado", sun: "Domingo" }[day];
    return [<article className={`${css.block} ${css.routineCard}`} key={`activities-${day}`}>
      <div className={css.blockHead}><h3>{label} · actividades</h3></div>
      <ol className={css.routineItems}>{items.map((item) => <li key={`${day}-${item.exerciseId}`}>
        <strong>{item.name}</strong><span>{item.modality === "cardio" ? `${item.reps} min` : item.modality === "calisthenics" ? `${item.sets} × ${item.reps} · peso corporal` : `${item.sets} × ${item.reps}${item.weightKg ? ` · ${String(item.weightKg).replace(".", ",")} kg` : ""}`}</span>
      </li>)}</ol>
    </article>];
  });

  const card = (r: Routine) => <article key={r.key} className={`${css.block} ${css.routineCard}`}>
    <div className={css.blockHead}><h3>{r.title}</h3>{editing !== r.key && <button onClick={() => { setEditing(r.key); setDraft(toText(r)); setError(""); }}>Editar</button>}</div>
    <div className={css.routineDays} aria-label="Qué días la hacés">
      {WEEK.map(([d, l]) => <button key={d} className={r.days.includes(d) ? css.dayOn : ""} aria-pressed={r.days.includes(d)} onClick={() => void toggleDay(r, d)}>{l}</button>)}
    </div>
    {editing === r.key
      ? <div className={css.routineEdit}>
          <textarea rows={Math.max(5, draft.split("\n").length + 1)} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={"Un ejercicio por línea:\nSentadilla 4x8 80 kg\nPrensa 4x12"} />
          {error && <p className="inline-error" role="alert">{error}</p>}
          <div className={css.routineActions}><button className="button button-secondary" onClick={() => setEditing(null)} disabled={saving}>Cancelar</button><button className="button button-primary" onClick={() => void save(r.key)} disabled={saving}>{saving ? "Guardando…" : "Guardar"}</button></div>
        </div>
      : <ol className={css.routineItems}>{r.items.map((i) => <li key={i.exerciseId}>{routineLine(i)}</li>)}</ol>}
    {!r.custom && editing !== r.key && <small className={css.routineHint}>Rutina de ejemplo. Tocá Editar para poner la tuya.</small>}
  </article>;

  return <section className={css.routineList}>
    {todayCard}
    {extraCards}
    <button className={`${css.block} ${css.routineCoach}`} onClick={onCoach}>
      <strong>¿Ya tenés tu rutina?</strong>
      <span>{allowedModes.includes("weights") ? "Contásela al coach por voz: “Mañana piernas: sentadilla 4x8 con 80, prensa 4x12…”. Él la guarda acá." : "Contale al coach si querés una actividad de cardio o calistenia. La deja lista para hoy."}</span>
    </button>
    {!allowedModes.includes("weights") && filtered.length === 0 && <p className={css.routineHint}>Todavía no hay rutinas de esas modalidades guardadas.</p>}
    {mine.map(card)}
    {others.length > 0 && <h3 className={css.routineSub}>Otras rutinas</h3>}
    {others.map(card)}
  </section>;
}
