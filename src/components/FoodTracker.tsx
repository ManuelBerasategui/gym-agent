"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import styles from "./FoodTracker.module.css";
import { mealFromLabel, withGrams, withoutItem } from "@/lib/food";
import FoodSources from "./FoodSources";

import type { FoodDiaryEntry, FoodHistoryDay, FoodMealDraft, FoodNutrients } from "@/types/food";

type FoodTrackerProps = {
  entries: FoodDiaryEntry[];
  history?: FoodHistoryDay[];
  loading?: boolean;
  saving?: boolean;
  error?: string;
  onAnalyze: (description: string) => Promise<FoodMealDraft>;
  onSave: (photo: File | null, draft: FoodMealDraft) => Promise<void>;
  onDelete: (entryId: string) => Promise<void>;
};

const EMPTY_NUTRIENTS: FoodNutrients = { caloriesKcal: 0, proteinG: 0, carbohydratesG: 0, fatG: 0 };

function displayNumber(value: number) {
  return new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(value);
}

function displayMacro(value: number) {
  return new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 }).format(value);
}

const LABEL_FIELDS: [string, string, string][] = [["name", "¿Qué es?", ""], ["portion", "Porción", "g"], ["kcal", "Calorías", "kcal"], ["protein", "Proteínas", "g"], ["carbs", "Carbohidratos", "g"], ["fat", "Grasas totales", "g"], ["eaten", "¿Cuánto comiste?", "g"]];

/** Saltos cómodos para ajustar la porción. */
const stepOf = (grams: number) => grams <= 40 ? 5 : grams <= 100 ? 10 : 25;

function mealTime(value: string) {
  return new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

export default function FoodTracker({ entries, history = [], loading = false, saving = false, error, onAnalyze, onSave, onDelete }: FoodTrackerProps) {
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const [description, setDescription] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [draft, setDraft] = useState<FoodMealDraft | null>(null);
  const [label, setLabel] = useState<Record<string, string> | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [localError, setLocalError] = useState("");
  const [pendingDelete, setPendingDelete] = useState("");

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  const total = useMemo(() => entries.reduce<FoodNutrients>((sum, entry) => ({
    caloriesKcal: sum.caloriesKcal + entry.nutrients.caloriesKcal,
    proteinG: sum.proteinG + entry.nutrients.proteinG,
    carbohydratesG: sum.carbohydratesG + entry.nutrients.carbohydratesG,
    fatG: sum.fatG + entry.nutrients.fatG,
  }), { ...EMPTY_NUTRIENTS }), [entries]);

  function choosePhoto(file?: File) {
    if (!file) return;
    if (!file.type.startsWith("image/")) { setLocalError("Elegí una imagen."); return; }
    if (file.size > 12 * 1024 * 1024) { setLocalError("La foto tiene que pesar menos de 12 MB."); return; }
    setPhoto(file);
    setPreviewUrl(URL.createObjectURL(file));
    setDraft(null);
    setLocalError("");
  }

  async function analyzeMeal() {
    if (!description.trim()) return;
    setAnalyzing(true); setLocalError("");
    try { setDraft(await onAnalyze(description)); }
    catch (cause) { setLocalError(cause instanceof Error ? cause.message : "No pudimos estimarlo. Probá de nuevo."); }
    finally { setAnalyzing(false); }
  }

  function readLabel() {
    if (!label) return;
    const num = (key: string) => label[key]?.trim() ? Number(label[key].replace(",", ".")) : NaN;
    setLocalError("");
    try { setDraft(mealFromLabel({ name: label.name ?? "", portion: num("portion"), caloriesKcal: num("kcal"), proteinG: num("protein"), carbohydratesG: num("carbs"), fatG: num("fat"), eaten: num("eaten") })); }
    catch (cause) { setLocalError(cause instanceof Error ? cause.message : "Revisá los datos de la etiqueta."); }
  }

  async function saveMeal() {
    if (!draft) return;
    setLocalError("");
    try {
      await onSave(photo, draft);
      setPhoto(null); setPreviewUrl(""); setDraft(null); setDescription(""); setLabel(null);
      if (cameraInput.current) cameraInput.current.value = "";
      if (galleryInput.current) galleryInput.current.value = "";
    } catch (cause) { setLocalError(cause instanceof Error ? cause.message : "No pudimos guardar esta comida."); }
  }

  async function deleteMeal(id: string) {
    setPendingDelete(id); setLocalError("");
    try { await onDelete(id); }
    catch (cause) { setLocalError(cause instanceof Error ? cause.message : "No pudimos borrar esta comida."); }
    finally { setPendingDelete(""); }
  }

  return <section className={styles.screen}>
    <header className={styles.heading}>
      <p className={styles.kicker}>TU REGISTRO DE HOY</p>
      <h1>Comé bien,<br />sin contar de memoria.</h1>
      <p>Contanos qué comiste y estimamos los nutrientes. Si querés, sumale una foto.</p>
    </header>

    <section className={styles.dailyCard} aria-label="Resumen nutricional de hoy">
      <div className={styles.calorieTotal}><span>CALORÍAS</span><strong>{displayNumber(total.caloriesKcal)} <small>kcal</small></strong><small>Consumidas hoy</small></div>
      <div className={styles.macroGrid}>
        <div><strong>{displayMacro(total.proteinG)}<small> g</small></strong><span>Proteínas</span></div>
        <div><strong>{displayMacro(total.carbohydratesG)}<small> g</small></strong><span>Carbohidratos</span></div>
        <div><strong>{displayMacro(total.fatG)}<small> g</small></strong><span>Grasas</span></div>
      </div>
    </section>

    <section className={styles.photoCard}>
      <div className={styles.sectionTop}><div><p className={styles.kicker}>SUMÁ UNA COMIDA</p><h2>¿Qué estás comiendo?</h2></div><span className={styles.photoMark} aria-hidden="true">◎</span></div>
      {(localError || error) && <p className={styles.error} role="alert">{localError || error}</p>}
      {photo && <Image className={styles.preview} style={{ marginTop: 15 }} src={previewUrl} alt="Vista previa de la comida" width={640} height={480} unoptimized />}
      {draft ? <div className={styles.analysis}>
        <p className={styles.kicker}>NUESTRA ESTIMACIÓN</p>
        <div className={styles.foodItems}>{draft.items.map((item) => <div className={styles.item} key={item.id}>
          <div className={styles.itemTop}><strong>{item.name}</strong><b>{displayNumber(item.caloriesKcal)} kcal</b></div>
          <small>{item.portion} · {displayMacro(item.proteinG)} g de proteína</small>
          <small>{item.label ? `Datos de la etiqueta: ${item.label}.` : item.recipe ? `Suma de ingredientes: ${item.recipe.join(", ")} (USDA).` : `${item.near ? "Equivalente más parecido en la tabla del USDA" : "Tabla del USDA"}: ${item.source}.`}</small>
          <div className={styles.grams}>
            <button type="button" aria-label={`Menos ${item.name}`} disabled={saving} onClick={() => setDraft(withGrams(draft, item.id, (item.grams ?? 0) - stepOf(item.grams ?? 0)))}>−</button>
            <label><input inputMode="numeric" aria-label={`Gramos de ${item.name}`} value={item.grams ?? ""} onFocus={(e) => e.target.select()} onChange={(e) => { const g = Number(e.target.value.replace(/\D/g, "")); if (g > 0) setDraft(withGrams(draft, item.id, g)); }} /> g</label>
            <button type="button" aria-label={`Más ${item.name}`} disabled={saving} onClick={() => setDraft(withGrams(draft, item.id, (item.grams ?? 0) + stepOf(item.grams ?? 0)))}>+</button>
            {draft.items.length > 1 && <button type="button" className={styles.drop} disabled={saving} onClick={() => setDraft(withoutItem(draft, item.id))}>Sacar</button>}
          </div>
        </div>)}</div>
        <div className={styles.draftMacros}><span>{displayNumber(draft.nutrients.caloriesKcal)} kcal</span><span>{displayMacro(draft.nutrients.proteinG)} g proteína</span><span>{displayMacro(draft.nutrients.carbohydratesG)} g carbos</span><span>{displayMacro(draft.nutrients.fatG)} g grasas</span></div>
        {Boolean(draft.unknown?.length) && <p className={styles.unknown}>No pude estimar: {draft.unknown?.join(", ")}. No está sumado.</p>}
        <p className={styles.disclaimer}>Es una estimación. Lo que más la cambia es la porción: ajustá los gramos si comiste más o menos.</p>
        <button className={styles.cameraButton} onClick={() => void saveMeal()} disabled={saving}>{saving ? "Guardando…" : "Guardar comida"}</button>
        <button className={styles.removePhoto} onClick={() => setDraft(null)} disabled={saving}>Corregir</button>
      </div> : label ? <form className={styles.label} onSubmit={(event) => { event.preventDefault(); readLabel(); }}>
        <p>Copiá los números de la porción que figura en el envase.</p>
        {LABEL_FIELDS.map(([key, title, unit]) => <label key={key} className={unit ? "" : styles.wide}><span>{title}</span><div><input value={label[key] ?? ""} inputMode={unit ? "decimal" : "text"} maxLength={unit ? 7 : 80} onChange={(event) => setLabel({ ...label, [key]: event.target.value })} />{unit && <b>{unit}</b>}</div></label>)}
        <button className={styles.cameraButton} type="submit">Calcular</button>
        <button className={styles.removePhoto} type="button" onClick={() => { setLabel(null); setLocalError(""); }}>Volver</button>
      </form> : <form className={styles.photoActions} onSubmit={(event) => { event.preventDefault(); void analyzeMeal(); }}>
        <input className={styles.mealInput} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={200} placeholder="Ej: milanesa con puré" aria-label="¿Qué comiste?" />
        <button className={styles.cameraButton} type="submit" disabled={analyzing || !description.trim()}>Estimar nutrientes</button>
        {photo ? <button type="button" className={styles.galleryButton} onClick={() => { setPhoto(null); setPreviewUrl(""); }}>Quitar foto</button>
          : <div className={styles.photoRow}><button type="button" className={styles.galleryButton} onClick={() => cameraInput.current?.click()}>Sacar foto</button><button type="button" className={styles.galleryButton} onClick={() => galleryInput.current?.click()}>Galería</button></div>}
        <button type="button" className={styles.removePhoto} onClick={() => { setLabel({ name: description }); setLocalError(""); }}>Viene en paquete: cargar la etiqueta</button>
      </form>}
      <input ref={cameraInput} className={styles.hiddenInput} type="file" accept="image/*" capture="environment" aria-label="Sacar foto a la comida" onChange={(event) => choosePhoto(event.target.files?.[0])} />
      <input ref={galleryInput} className={styles.hiddenInput} type="file" accept="image/*" aria-label="Elegir foto de la galería" onChange={(event) => choosePhoto(event.target.files?.[0])} />
      <p className={styles.photoHint}>Revisás la estimación antes de guardarla. La foto queda de recuerdo: no se usa para calcular.</p>
    </section>

    <FoodSources />

    <section className={styles.diary}>
      <div className={styles.diaryTitle}><div><p className={styles.kicker}>LO QUE COMISTE</p><h2>Hoy</h2></div><span>{entries.length} {entries.length === 1 ? "comida" : "comidas"}</span></div>
      {loading ? <p className={styles.empty}>Cargando tu registro…</p> : entries.length ? <div className={styles.entries}>{entries.map((entry) => <article className={styles.entry} key={entry.id}>
        {entry.photoUrl ? <Image className={styles.entryPhoto} src={entry.photoUrl} alt="Comida registrada" width={116} height={116} unoptimized /> : <span className={styles.entryPhotoFallback} aria-hidden="true">◉</span>}
        <div className={styles.entryContent}><div className={styles.entryTop}><div><small>{mealTime(entry.createdAt)}</small><strong>{entry.name}</strong></div><button aria-label={`Borrar ${entry.name}`} onClick={() => void deleteMeal(entry.id)} disabled={pendingDelete === entry.id}>{pendingDelete === entry.id ? "…" : "×"}</button></div>
          <p>{entry.items.map((item) => item.name).join(" · ")}</p><div className={styles.entryMacros}><b>{displayNumber(entry.nutrients.caloriesKcal)} kcal</b><span>{displayMacro(entry.nutrients.proteinG)} g prot.</span><span>{displayMacro(entry.nutrients.carbohydratesG)} g carbos</span><span>{displayMacro(entry.nutrients.fatG)} g grasas</span></div>
        </div>
      </article>)}</div> : <div className={styles.empty}><span aria-hidden="true">◌</span><strong>Todavía no anotaste comidas.</strong><p>Escribí qué comiste y empezamos a llevar la cuenta.</p></div>}
    </section>
    {history.length > 0 && <section className={styles.diary}>
      <div className={styles.diaryTitle}><div><p className={styles.kicker}>HISTORIAL</p><h2>Días anteriores</h2></div></div>
      <div className={styles.entries}>{history.map((day) => <article className={styles.historyDay} key={day.date}>
        <div><strong>{new Intl.DateTimeFormat("es-AR", { weekday: "long", day: "numeric", month: "short", timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(`${day.date}T12:00:00-03:00`))}</strong><b>{displayNumber(day.caloriesKcal)} kcal</b></div>
        <p>{day.meals.join(" · ")}</p><small>{displayMacro(day.proteinG)} g prot. · {displayMacro(day.carbohydratesG)} g carbos · {displayMacro(day.fatG)} g grasas</small>
      </article>)}</div>
    </section>}
  </section>;
}
