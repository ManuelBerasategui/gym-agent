"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import styles from "./FoodTracker.module.css";

export type FoodNutrients = {
  caloriesKcal: number;
  proteinG: number;
  carbohydratesG: number;
  fatG: number;
};

export type FoodItem = FoodNutrients & {
  id: string;
  name: string;
  portion: string;
};

export type FoodMealDraft = {
  name: string;
  items: FoodItem[];
  nutrients: FoodNutrients;
};

export type FoodDiaryEntry = FoodMealDraft & {
  id: string;
  createdAt: string;
  photoUrl: string | null;
};

type FoodTrackerProps = {
  entries: FoodDiaryEntry[];
  loading?: boolean;
  saving?: boolean;
  error?: string;
  onAnalyze?: (photo: File) => Promise<FoodMealDraft>;
  onSave?: (photo: File, draft: FoodMealDraft) => Promise<void>;
  onDelete?: (entryId: string) => Promise<void>;
};

const EMPTY_NUTRIENTS: FoodNutrients = { caloriesKcal: 0, proteinG: 0, carbohydratesG: 0, fatG: 0 };

function displayNumber(value: number) {
  return new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(value);
}

function displayMacro(value: number) {
  return new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 }).format(value);
}

function mealTime(value: string) {
  return new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

export default function FoodTracker({ entries, loading = false, saving = false, error, onAnalyze, onSave, onDelete }: FoodTrackerProps) {
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [draft, setDraft] = useState<FoodMealDraft | null>(null);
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
    if (!file.type.startsWith("image/")) { setLocalError("Elegí una imagen para analizar."); return; }
    if (file.size > 12 * 1024 * 1024) { setLocalError("La foto tiene que pesar menos de 12 MB."); return; }
    setPhoto(file);
    setPreviewUrl(URL.createObjectURL(file));
    setDraft(null);
    setLocalError("");
  }

  async function analyzePhoto() {
    if (!photo || !onAnalyze) return;
    setAnalyzing(true); setLocalError("");
    try { setDraft(await onAnalyze(photo)); }
    catch (cause) { setLocalError(cause instanceof Error ? cause.message : "No pudimos leer la foto. Probá de nuevo."); }
    finally { setAnalyzing(false); }
  }

  async function saveMeal() {
    if (!photo || !draft || !onSave) return;
    setLocalError("");
    try {
      await onSave(photo, draft);
      setPhoto(null); setPreviewUrl(""); setDraft(null);
      if (cameraInput.current) cameraInput.current.value = "";
      if (galleryInput.current) galleryInput.current.value = "";
    } catch (cause) { setLocalError(cause instanceof Error ? cause.message : "No pudimos guardar esta comida."); }
  }

  async function deleteMeal(id: string) {
    if (!onDelete) return;
    setPendingDelete(id); setLocalError("");
    try { await onDelete(id); }
    catch (cause) { setLocalError(cause instanceof Error ? cause.message : "No pudimos borrar esta comida."); }
    finally { setPendingDelete(""); }
  }

  return <section className={styles.screen}>
    <header className={styles.heading}>
      <p className={styles.kicker}>TU REGISTRO DE HOY</p>
      <h1>Comé bien,<br />sin contar de memoria.</h1>
      <p>Una foto alcanza para estimar lo que hay en tu plato.</p>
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
      {!photo ? <div className={styles.photoActions}>
        <button className={styles.cameraButton} onClick={() => cameraInput.current?.click()}><span aria-hidden="true">⌾</span>Sacar foto</button>
        <button className={styles.galleryButton} onClick={() => galleryInput.current?.click()}>Elegir de galería</button>
      </div> : <div className={styles.review}>
        <Image className={styles.preview} src={previewUrl} alt="Vista previa de la comida" width={640} height={480} unoptimized />
        {draft ? <div className={styles.analysis}>
          <p className={styles.kicker}>ESTO VEMOS EN TU PLATO</p><h3>{draft.name}</h3>
          <div className={styles.foodItems}>{draft.items.map((item) => <div className={styles.foodItem} key={item.id}><span><strong>{item.name}</strong><small>{item.portion}</small></span><span>{displayNumber(item.caloriesKcal)} kcal</span></div>)}</div>
          <div className={styles.draftMacros}><span>{displayNumber(draft.nutrients.caloriesKcal)} kcal</span><span>{displayMacro(draft.nutrients.proteinG)} g proteína</span><span>{displayMacro(draft.nutrients.carbohydratesG)} g carbos</span><span>{displayMacro(draft.nutrients.fatG)} g grasas</span></div>
          <p className={styles.disclaimer}>Es una estimación visual. La porción y la preparación pueden cambiar los valores.</p>
          <button className={styles.cameraButton} onClick={() => void saveMeal()} disabled={saving || !onSave}>{saving ? "Guardando…" : "Guardar comida"}</button>
        </div> : <div className={styles.analyzePrompt}>
          <strong>{photo.name}</strong><small>{(photo.size / (1024 * 1024)).toFixed(1)} MB</small>
          <button className={styles.cameraButton} onClick={() => void analyzePhoto()} disabled={analyzing || !onAnalyze}>{analyzing ? "Mirando tu plato…" : onAnalyze ? "Analizar comida" : "Análisis por foto en preparación"}</button>
          {!onAnalyze && <p className={styles.disclaimer}>La cámara y el resumen ya están listos. Falta conectar el análisis y el guardado del backend.</p>}
          <button className={styles.removePhoto} onClick={() => { setPhoto(null); setPreviewUrl(""); setDraft(null); }}>Elegir otra foto</button>
        </div>}
      </div>}
      <input ref={cameraInput} className={styles.hiddenInput} type="file" accept="image/*" capture="environment" aria-label="Sacar foto a la comida" onChange={(event) => choosePhoto(event.target.files?.[0])} />
      <input ref={galleryInput} className={styles.hiddenInput} type="file" accept="image/*" aria-label="Elegir foto de la galería" onChange={(event) => choosePhoto(event.target.files?.[0])} />
      <p className={styles.photoHint}>Revisás la estimación antes de guardarla.</p>
    </section>

    <section className={styles.diary}>
      <div className={styles.diaryTitle}><div><p className={styles.kicker}>LO QUE COMISTE</p><h2>Hoy</h2></div><span>{entries.length} {entries.length === 1 ? "comida" : "comidas"}</span></div>
      {loading ? <p className={styles.empty}>Cargando tu registro…</p> : entries.length ? <div className={styles.entries}>{entries.map((entry) => <article className={styles.entry} key={entry.id}>
        {entry.photoUrl ? <Image className={styles.entryPhoto} src={entry.photoUrl} alt="Comida registrada" width={116} height={116} unoptimized /> : <span className={styles.entryPhotoFallback} aria-hidden="true">◉</span>}
        <div className={styles.entryContent}><div className={styles.entryTop}><div><small>{mealTime(entry.createdAt)}</small><strong>{entry.name}</strong></div><button aria-label={`Borrar ${entry.name}`} onClick={() => void deleteMeal(entry.id)} disabled={!onDelete || pendingDelete === entry.id}>{pendingDelete === entry.id ? "…" : "×"}</button></div>
          <p>{entry.items.map((item) => item.name).join(" · ")}</p><div className={styles.entryMacros}><b>{displayNumber(entry.nutrients.caloriesKcal)} kcal</b><span>{displayMacro(entry.nutrients.proteinG)} g prot.</span><span>{displayMacro(entry.nutrients.carbohydratesG)} g carbos</span><span>{displayMacro(entry.nutrients.fatG)} g grasas</span></div>
        </div>
      </article>)}</div> : <div className={styles.empty}><span aria-hidden="true">◌</span><strong>Todavía no anotaste comidas.</strong><p>Sacale una foto a lo que comés y empezamos a llevar la cuenta.</p></div>}
    </section>
    {(localError || error) && <p className={styles.error} role="alert">{localError || error}</p>}
  </section>;
}
