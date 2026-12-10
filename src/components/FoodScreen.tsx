"use client";
import { useCallback, useEffect, useState } from "react";
import FoodTracker from "@/components/FoodTracker";
import { deleteFoodMeal, estimateMeal, getFoodDiary, getFoodHistory, saveFoodMeal } from "@/lib/food";
import type { FoodDiaryEntry, FoodHistoryDay } from "@/types/food";

/** Comida conectada a Supabase: diario del día, fotos privadas y guardado. */
export default function FoodScreen() {
  const [entries, setEntries] = useState<FoodDiaryEntry[]>([]);
  const [history, setHistory] = useState<FoodHistoryDay[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const reload = useCallback(() => getFoodDiary().then((e) => { setEntries(e); setError(""); }).catch((e) => setError(e.message)).finally(() => setLoading(false)), []);
  useEffect(() => { void reload(); getFoodHistory().then(setHistory).catch((e) => setError(e.message)); }, [reload]);
  return <FoodTracker entries={entries} history={history} loading={loading} saving={saving} error={error}
    onAnalyze={async (text) => estimateMeal(text)}
    onSave={async (photo, draft) => { setSaving(true); try { await saveFoodMeal(photo, draft); await reload(); } finally { setSaving(false); } }}
    onDelete={async (id) => { await deleteFoodMeal(id); await reload(); }} />;
}
