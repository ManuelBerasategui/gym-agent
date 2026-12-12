"use client";

import { useEffect, useRef, useState } from "react";
import CoachChat from "@/components/CoachChat";
import FoodScreen from "@/components/FoodScreen";
import Landing from "@/components/Landing";
import { demoRequested, loadDemoHistory } from "@/lib/demo";
import { bootAgent, getCalendar, getHistory, interpretVoice } from "@/lib/agent";
import { finishSession, logSet, swapExercise } from "@/lib/gym";
import { saveProfile, setPrefs, showBriefNotification, startSession } from "@/lib/plan";
import { listen, logVoiceEntry, speechSupported } from "@/lib/voice";
import type { AgentBoot, CalendarDay, DayKey, Feel, HistoryDay, Session, SessionSummary, TemplateKey, UserPrefs, VoiceEntry } from "@/types/gym";

type Page = "today" | "coach" | "training" | "calendar" | "history" | "food" | "preferences";
type Goal = "strength" | "hypertrophy" | "endurance";
type Survey = { goal: Goal | null; daysPerWeek: number | null; heightCm: string; weightKg: string };
type VoiceFlow = "closed" | "listening" | "missing" | "confirm";

const DAY_OPTIONS: { key: DayKey; label: string }[] = [
  { key: "mon", label: "Lun" }, { key: "tue", label: "Mar" }, { key: "wed", label: "Mié" },
  { key: "thu", label: "Jue" }, { key: "fri", label: "Vie" }, { key: "sat", label: "Sáb" }, { key: "sun", label: "Dom" },
];
const TEMPLATE_OPTIONS: { value: TemplateKey; label: string }[] = [
  { value: "push", label: "Pecho, hombros y tríceps" },
  { value: "pull", label: "Espalda y bíceps" },
  { value: "legs", label: "Piernas" },
];
const VISIBLE_OPTIONS: { key: keyof UserPrefs["visible"]; label: string; description: string }[] = [
  { key: "food", label: "Registro de comida", description: "Lo que comés y sus nutrientes" },
  { key: "calendar", label: "Calendario", description: "Qué tocó y qué hiciste" },
  { key: "timer", label: "Descanso", description: "Tiempo entre series" },
  { key: "coachTips", label: "Propuestas para hoy", description: "Sugerencias para tu rutina" },
  { key: "history", label: "Historial", description: "Tus entrenamientos anteriores" },
  { key: "voice", label: "Registro por voz", description: "Contá lo que hiciste" },
];
const INITIAL_SURVEY: Survey = { goal: null, daysPerWeek: null, heightCm: "", weightKg: "" };
const EMPTY_EXERCISES: Session["exercises"] = [];

function dayLabel(date: string) {
  const value = new Date(`${date}T12:00:00`);
  return new Intl.DateTimeFormat("es-AR", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Argentina/Buenos_Aires" }).format(value);
}
function weightLabel(value: number) {
  return `${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(value)} kg`;
}
function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
function errorText(error: unknown) {
  return error instanceof Error ? error.message : "No pudimos cargarlo. Probá de nuevo.";
}
function getMissingQuestion(missing?: string) {
  if (missing === "exercise") return "¿Qué ejercicio hiciste?";
  if (missing === "reps") return "¿Cuántas repeticiones hiciste?";
  return "¿Con cuántos kilos?";
}
function datePart(date: string) { return Number(date.slice(8, 10)); }

export default function Home() {
  const [surveyChecked, setSurveyChecked] = useState(false);
  const [surveyDone, setSurveyDone] = useState(false);
  const [surveyStep, setSurveyStep] = useState(0);
  const [survey, setSurvey] = useState<Survey>(INITIAL_SURVEY);
  const [surveyError, setSurveyError] = useState("");
  const [surveySaving, setSurveySaving] = useState(false);
  const [boot, setBoot] = useState<AgentBoot | null>(null);
  const [bootAttempt, setBootAttempt] = useState(0);
  const [session, setSession] = useState<Session | null>(null);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [page, setPage] = useState<Page>("today");
  const [started, setStarted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [coachMessage, setCoachMessage] = useState("");
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [entryDrafts, setEntryDrafts] = useState<Record<string, { reps: string; weightKg: string }>>({});
  const [restLeft, setRestLeft] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);
  const [restStarted, setRestStarted] = useState(false);
  const [swapping, setSwapping] = useState(false);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [calendarDays, setCalendarDays] = useState<CalendarDay[]>([]);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [calendarMode, setCalendarMode] = useState<"list" | "month">("list");
  const [calendarMonth, setCalendarMonth] = useState({ year: 2000, month: 1 });
  const [history, setHistory] = useState<HistoryDay[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [voiceFlow, setVoiceFlow] = useState<VoiceFlow>("closed");
  const [voiceText, setVoiceText] = useState("");
  const [voiceEntry, setVoiceEntry] = useState<VoiceEntry | null>(null);
  const [voiceAnswer, setVoiceAnswer] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const stopListening = useRef<null | (() => void)>(null);
  const notifiedDate = useRef("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const now = new Date();
      setCalendarMonth({ year: now.getFullYear(), month: now.getMonth() + 1 });
      try {
        const saved = window.localStorage.getItem("gym-agent-onboarding-v1");
        if (saved) {
          const parsed = JSON.parse(saved) as Survey;
          setSurvey(parsed);
          setSurveyDone(true);
        } else if (demoRequested()) setSurveyDone(true);
      } catch { /* Si el navegador no permite guardar localmente, mostramos la encuesta. */ }
      setSurveyChecked(true);
      setVoiceSupported(speechSupported());
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!surveyChecked || !surveyDone) return;
    let cancelled = false;
    (demoRequested() ? loadDemoHistory() : Promise.resolve()).then(() => bootAgent()).then((result) => {
      if (cancelled) return;
      setBoot(result);
      setSession(result.session);
      if (result.prefs.notificationsEnabled && notifiedDate.current !== result.brief.date) {
        notifiedDate.current = result.brief.date;
        void showBriefNotification(result.brief);
      }
    }).catch((cause: unknown) => {
      if (!cancelled) setError(errorText(cause));
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [surveyChecked, surveyDone, bootAttempt]);

  useEffect(() => {
    if (page !== "calendar" || calendarMode !== "list" || calendarLoading) return;
    document.querySelector(".calendar-day-card.today")?.scrollIntoView({ block: "center" });
  }, [page, calendarMode, calendarLoading, calendarDays]);

  const exercises = session?.exercises ?? EMPTY_EXERCISES;
  const activeExercise = exercises.find((exercise) => exercise.sets.length < exercise.targetSets) ?? null;
  const completedSets = exercises.reduce((total, exercise) => total + exercise.sets.length, 0);
  const totalSets = exercises.reduce((total, exercise) => total + exercise.targetSets, 0);
  const completedExercises = exercises.filter((exercise) => exercise.sets.length >= exercise.targetSets).length;
  const setNumber = (activeExercise?.sets.length ?? 0) + 1;
  const visible = boot?.prefs.visible;
  const canShowVoice = Boolean(visible?.voice && voiceSupported && session && activeExercise);
  const reps = activeExercise ? entryDrafts[activeExercise.id]?.reps ?? String(activeExercise.targetReps) : "";
  const weightKg = activeExercise ? entryDrafts[activeExercise.id]?.weightKg ?? String(activeExercise.targetWeightKg).replace(".", ",") : "";
  function updateEntryDraft(field: "reps" | "weightKg", value: string) {
    if (!activeExercise) return;
    setEntryDrafts((current) => ({ ...current, [activeExercise.id]: { reps: current[activeExercise.id]?.reps ?? String(activeExercise.targetReps), weightKg: current[activeExercise.id]?.weightKg ?? String(activeExercise.targetWeightKg).replace(".", ","), [field]: value } }));
  }

  useEffect(() => {
    if (!timerRunning) return;
    const timer = window.setInterval(() => {
      setRestLeft((remaining) => {
        if (remaining <= 1) { window.clearInterval(timer); setTimerRunning(false); return 0; }
        return remaining - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [timerRunning]);

  function finishLocally(finalSummary: SessionSummary) {
    setSummary(finalSummary);
    setPage("today");
    setRestLeft(0);
    setTimerRunning(false);
    setRestStarted(false);
  }

  async function finishCurrentSession(current: Session) {
    setSaving(true);
    setError("");
    try {
      finishLocally(await finishSession(current.id));
    } catch (cause) { setError(errorText(cause)); }
    finally { setSaving(false); }
  }

  async function saveSet(feel: Feel) {
    if (!session || !activeExercise) return;
    const repsValue = Number(reps);
    const weightValue = Number(weightKg.replace(",", "."));
    if (!repsValue || repsValue < 1 || !Number.isFinite(weightValue) || weightValue < 0) {
      setError("Revisá las repeticiones y el peso."); setFeedbackOpen(false); return;
    }
    setSaving(true); setError("");
    try {
      const result = await logSet({ sessionExerciseId: activeExercise.id, reps: repsValue, weightKg: weightValue, restSeconds: activeExercise.restSeconds, feel });
      setSession(result.session);
      const adjustedExercise = result.session.exercises.find((exercise) => exercise.id === activeExercise.id);
      if (adjustedExercise) setEntryDrafts((current) => ({ ...current, [activeExercise.id]: { reps: String(adjustedExercise.targetReps), weightKg: String(adjustedExercise.targetWeightKg).replace(".", ",") } }));
      setCoachMessage(result.decision.message);
      setFeedbackOpen(false);
      const allDone = result.session.exercises.every((exercise) => exercise.sets.length >= exercise.targetSets);
      if (allDone) {
        finishLocally(await finishSession(result.session.id));
      } else {
        const updated = result.session.exercises.find((exercise) => exercise.id === activeExercise.id);
        const nextRest = updated?.restSeconds ?? result.decision.next?.restSeconds ?? activeExercise.restSeconds;
        setRestLeft(nextRest); setRestStarted(true); setTimerRunning(nextRest > 0);
      }
    } catch (cause) { setError(errorText(cause)); }
    finally { setSaving(false); }
  }

  async function handleSwap(exercise = activeExercise) {
    if (!exercise) return;
    setSwapping(true); setError("");
    try {
      const result = await swapExercise(exercise.id);
      setSession(result.session); setCoachMessage(result.message);
      setRestLeft(0); setTimerRunning(false); setRestStarted(false);
    } catch (cause) { setError(errorText(cause)); }
    finally { setSwapping(false); }
  }

  async function startToday() {
    if (!boot || boot.brief.isRestDay) return;
    setLoading(true); setError("");
    try {
      const created = await startSession(boot.brief.templateKey ?? undefined);
      setSession(created); setPage("training"); setCoachMessage("");
      setBoot((current) => current ? { ...current, session: created } : current);
    } catch (cause) { setError(errorText(cause)); }
    finally { setLoading(false); }
  }

  async function savePreferences(patch: Parameters<typeof setPrefs>[0]) {
    if (!boot) return;
    setPrefsSaving(true); setError("");
    try {
      const updated = await setPrefs(patch);
      setBoot((current) => current ? { ...current, prefs: updated } : current);
    } catch (cause) { setError(errorText(cause)); }
    finally { setPrefsSaving(false); }
  }

  async function openCalendar() {
    if (!boot?.prefs.visible.calendar) return;
    setPage("calendar"); setCalendarLoading(true); setError("");
    try { setCalendarDays(await getCalendar(calendarMonth.year, calendarMonth.month)); }
    catch (cause) { setError(errorText(cause)); }
    finally { setCalendarLoading(false); }
  }

  async function moveCalendarMonth(delta: number) {
    const next = new Date(calendarMonth.year, calendarMonth.month - 1 + delta, 1);
    const newMonth = { year: next.getFullYear(), month: next.getMonth() + 1 };
    setCalendarMonth(newMonth); setCalendarLoading(true); setError("");
    try { setCalendarDays(await getCalendar(newMonth.year, newMonth.month)); }
    catch (cause) { setError(errorText(cause)); }
    finally { setCalendarLoading(false); }
  }

  async function openHistory() {
    if (!boot?.prefs.visible.history) return;
    setPage("history"); setHistoryLoading(true); setError("");
    try { setHistory(await getHistory(60)); }
    catch (cause) { setError(errorText(cause)); }
    finally { setHistoryLoading(false); }
  }

  function openVoice() {
    if (!session || !activeExercise) return;
    setVoiceText(""); setVoiceEntry(null); setVoiceError(""); setVoiceAnswer(""); setVoiceFlow("listening");
    stopListening.current = listen((text) => {
      setVoiceText(text);
      const intent = interpretVoice(text, session, activeExercise.id);
      if (intent.type === "log") {
        setVoiceEntry(intent.entry);
        setVoiceFlow(intent.entry.missing.length ? "missing" : "confirm");
      } else if (intent.type === "busy_machine") {
        setVoiceFlow("closed"); void handleSwap(activeExercise);
      } else if (intent.type === "finish") {
        setVoiceFlow("closed"); void finishCurrentSession(session);
      } else {
        setVoiceError("No te entendí, probá de nuevo."); setVoiceFlow("closed");
      }
    }, (message) => {
      if (message && message !== "aborted") setVoiceError(message === "not-allowed" ? "Activá el micrófono para registrar por voz." : "No te escuché bien. Probá de nuevo.");
      setVoiceFlow((current) => current === "listening" ? "closed" : current);
    });
  }

  function answerVoiceDetail() {
    if (!voiceEntry || !session || !voiceEntry.missing.length) return;
    const missing = voiceEntry.missing[0];
    const answer = voiceAnswer.trim();
    if (!answer) return;
    const next: VoiceEntry = { ...voiceEntry, missing: [...voiceEntry.missing] };
    if (missing === "exercise") {
      const normalized = answer.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const match = session.exercises.find((item) => item.exercise.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").includes(normalized));
      if (!match) { setVoiceError("No encontré ese ejercicio en la rutina de hoy."); return; }
      next.sessionExerciseId = match.id; next.exerciseName = match.exercise.name;
    } else if (missing === "reps") {
      const value = Number(answer); if (!value || value < 1) { setVoiceError("Decime cuántas repeticiones hiciste."); return; } next.reps = value;
    } else {
      const value = Number(answer.replace(",", ".")); if (!Number.isFinite(value) || value < 0) { setVoiceError("Decime el peso en kilos."); return; } next.weightKg = value;
    }
    next.missing = next.missing.filter((item) => item !== missing);
    setVoiceEntry(next); setVoiceAnswer(""); setVoiceError("");
    if (!next.missing.length) setVoiceFlow("confirm");
  }

  async function confirmVoiceEntry(feel: Feel) {
    if (!voiceEntry) return;
    setSaving(true); setError(""); setVoiceError("");
    try {
      const result = await logVoiceEntry(voiceEntry, feel);
      setSession(result.session); setCoachMessage(result.message); setVoiceFlow("closed");
      const allDone = result.session.exercises.every((exercise) => exercise.sets.length >= exercise.targetSets);
      if (allDone) finishLocally(await finishSession(result.session.id));
    } catch (cause) { setVoiceError(errorText(cause)); }
    finally { setSaving(false); }
  }

  async function submitSurvey() {
    setSurveyError("");
    if (surveyStep === 0 && !survey.goal) { setSurveyError("Elegí una opción para seguir."); return; }
    if (surveyStep === 1 && !survey.daysPerWeek) { setSurveyError("Elegí cuántos días pensás venir."); return; }
    if (surveyStep === 2) {
      const height = Number(survey.heightCm); const weight = Number(survey.weightKg.replace(",", "."));
      if (height < 100 || height > 250 || weight < 30 || weight > 350) { setSurveyError("Revisá la altura y el peso."); return; }
      const completed = { ...survey, heightCm: String(height), weightKg: String(weight) };
      setSurvey(completed);
      try { window.localStorage.setItem("gym-agent-onboarding-v1", JSON.stringify(completed)); } catch { /* Sigue en esta sesión. */ }
      const days = Math.round(Number(completed.daysPerWeek));
      setLoading(true);
      setSurveySaving(true);
      try {
        await saveProfile({ goal: completed.goal || null, daysPerWeek: days >= 1 && days <= 7 ? days : null, heightCm: height, weightKg: weight });
        setSurveyDone(true);
      } catch {
        setSurveyError("No pudimos guardar tus datos. Revisá tu conexión e intentá de nuevo.");
      } finally { setSurveySaving(false); }
      return;
    }
    setSurveyStep((step) => step + 1);
  }

  function renderSurvey() {
    const heading = ["¿Qué querés conseguir?", "¿Cuántos días pensás venir?", "¿Cuánto medís y cuánto pesás?"][surveyStep];
    return <main className="phone-app survey-app">
      <header className="app-header"><span className="wordmark">GYM<span>AGENT</span></span><span className="survey-counter">{surveyStep + 1} / 3</span></header>
      <div className="survey-progress"><span style={{ width: `${((surveyStep + 1) / 3) * 100}%` }} /></div>
      <section className="survey-content"><p className="section-kicker">PARA ACOMPAÑARTE MEJOR</p><h1>{heading}</h1>
        {surveyStep === 0 && <div className="choice-list">{([{ value: "strength", title: "Fuerza", copy: "Levantar cada vez más." }, { value: "hypertrophy", title: "Ganar músculo", copy: "Construir masa muscular." }, { value: "endurance", title: "Resistencia", copy: "Aguantar más y cansarte menos." }] as const).map((option) => <button key={option.value} className={`choice-card ${survey.goal === option.value ? "selected" : ""}`} onClick={() => setSurvey((current) => ({ ...current, goal: option.value }))}><span className="choice-radio" /><span><strong>{option.title}</strong><small>{option.copy}</small></span></button>)}</div>}
        {surveyStep === 1 && (
          <div className="days-grid">
            {[2, 3, 4].map((days) => (
              <button key={days} className={`day-choice ${survey.daysPerWeek === days ? "selected" : ""}`} onClick={() => setSurvey((current) => ({ ...current, daysPerWeek: days }))}>
                {days}<small>días</small>
              </button>
            ))}
            <button className={`day-choice other-choice ${survey.daysPerWeek && ![2, 3, 4].includes(survey.daysPerWeek) ? "selected" : ""}`} onClick={() => setSurvey((current) => ({ ...current, daysPerWeek: current.daysPerWeek && ![2, 3, 4].includes(current.daysPerWeek) ? current.daysPerWeek : 5 }))}>
              Otro<small>{survey.daysPerWeek && ![2, 3, 4].includes(survey.daysPerWeek) ? `${survey.daysPerWeek} días` : "elegir"}</small>
            </button>
            {survey.daysPerWeek && ![2, 3, 4].includes(survey.daysPerWeek) && (
              <label className="other-days-field">¿Cuántos días?
                <input type="number" min="1" max="7" value={survey.daysPerWeek} onChange={(event) => setSurvey((current) => ({ ...current, daysPerWeek: Number(event.target.value) }))} />
              </label>
            )}
          </div>
        )}
        {surveyStep === 2 && <div className="measure-fields"><label><span>ALTURA</span><div><input inputMode="numeric" type="number" placeholder="170" value={survey.heightCm} onChange={(event) => setSurvey((current) => ({ ...current, heightCm: event.target.value }))} /><b>cm</b></div></label><label><span>PESO</span><div><input inputMode="decimal" type="number" placeholder="70" value={survey.weightKg} onChange={(event) => setSurvey((current) => ({ ...current, weightKg: event.target.value }))} /><b>kg</b></div></label></div>}
        {surveyError && <p className="inline-error" role="alert">{surveyError}</p>}
        <div className="survey-actions">{surveyStep > 0 && <button className="button button-secondary" disabled={surveySaving} onClick={() => { setSurveyStep((step) => step - 1); setSurveyError(""); }}>Atrás</button>}<button className="button button-primary full-button" disabled={surveySaving} onClick={() => void submitSurvey()}>{surveySaving ? "Guardando…" : surveyStep === 2 ? "Empezar" : "Seguir"} <span aria-hidden="true">→</span></button></div>
        <p className="survey-footnote">Podés cambiar estas opciones cuando quieras.</p>
      </section>
    </main>;
  }

  if (!surveyChecked) return <main className="phone-app"><header className="app-header"><span className="wordmark">GYM<span>AGENT</span></span></header><div className="loading-state"><span className="loading-mark" /><p>Un segundo…</p></div></main>;
  if (!surveyDone && !started) return <Landing onStart={() => { setStarted(true); window.scrollTo(0, 0); }} />;
  if (!surveyDone) return renderSurvey();
  if (loading && !boot) return <main className="phone-app"><header className="app-header"><span className="wordmark">GYM<span>AGENT</span></span></header><div className="loading-state"><span className="loading-mark" /><p>Cargando tu día…</p></div></main>;
  if (error && !boot) return <main className="phone-app"><header className="app-header"><span className="wordmark">GYM<span>AGENT</span></span></header><section className="empty-state"><span className="state-icon">!</span><p className="section-kicker">NO PUDIMOS CARGARLO</p><h1>Probemos de nuevo.</h1><p className="state-copy">{error}</p><button className="button button-primary full-button" onClick={() => { setError(""); setLoading(true); setBootAttempt((attempt) => attempt + 1); }}>Reintentar</button></section></main>;

  const prefs = boot?.prefs;
  const date = boot?.brief.date;
  const activeDateLabel = date ? dayLabel(date) : "Hoy";
  const monthDate = new Date(calendarMonth.year, calendarMonth.month - 1, 15);
  const monthLabel = new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric" }).format(monthDate);
  const firstWeekday = (new Date(calendarMonth.year, calendarMonth.month - 1, 1).getDay() + 6) % 7;
  const blankCalendarDays = Array.from({ length: firstWeekday }, (_, index) => `blank-${index}`);

  const mainHeader = (title?: string) => <header className="app-header"><button className="header-back" onClick={() => setPage("today")} aria-label="Volver">‹</button><div className="header-title"><span className="wordmark">GYM<span>AGENT</span></span>{title && <small>{title}</small>}</div><span className="header-spacer" /></header>;
  const homeHeader = <header className="app-header"><span className="wordmark">GYM<span>AGENT</span></span><button className="personalize-link" onClick={() => setPage("preferences")}>Tu pantalla <span>☷</span></button></header>;
  const bottomNav = <nav className="bottom-nav" aria-label="Secciones">
    <button aria-label="Hoy" title="Hoy" aria-current={page === "today" ? "page" : undefined} className={page === "today" ? "active" : ""} onClick={() => setPage("today")}><span aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m3 10 9-7 9 7"/><path d="M5 9v11h14V9M9 20v-6h6v6"/></svg></span></button>
    <button aria-label="Coach" title="Coach" aria-current={page === "coach" ? "page" : undefined} className={page === "coach" ? "active" : ""} onClick={() => setPage("coach")}><span aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-5.5a7.5 7.5 0 1 1 17-4Z"/><path d="M8 12h.01M12 12h.01M16 12h.01" strokeWidth="2.5"/></svg></span></button>
    {prefs?.visible.food !== false && <button aria-label="Comida" title="Comida" aria-current={page === "food" ? "page" : undefined} className={page === "food" ? "active" : ""} onClick={() => setPage("food")}><span aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="13" r="7.5"/><path d="M4 3v5M2 3v3a2 2 0 0 0 4 0V3M4 8v13M19 3v18m0-18c-2 2-3 4-3 7h3"/></svg></span></button>}
    {prefs?.visible.calendar && <button aria-label="Calendario" title="Calendario" aria-current={page === "calendar" ? "page" : undefined} className={page === "calendar" ? "active" : ""} onClick={() => void openCalendar()}><span aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M7 3v4m10-4v4M3 10h18"/></svg></span></button>}
    {prefs?.visible.history && <button aria-label="Historial" title="Historial" aria-current={page === "history" ? "page" : undefined} className={page === "history" ? "active" : ""} onClick={() => void openHistory()}><span aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19V5m0 14h17"/><path d="m7 15 4-4 3 2 6-7"/><path d="M16 6h4v4"/></svg></span></button>}
    <button aria-label="Tu pantalla" title="Tu pantalla" aria-current={page === "preferences" ? "page" : undefined} className={page === "preferences" ? "active" : ""} onClick={() => setPage("preferences")}><span aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.4 1.1-1.5 2.6-1.7-.7a8 8 0 0 1-1.7 1l-.3 1.9h-3l-.3-1.9a8 8 0 0 1-1.7-1l-1.7.7-1.5-2.6 1.5-1.1a8 8 0 0 1 0-2l-1.5-1.1 1.5-2.6 1.7.7a8 8 0 0 1 1.7-1l.3-1.9h3l.3 1.9a8 8 0 0 1 1.7 1l1.7-.7 1.5 2.6-1.5 1.1a8 8 0 0 1 0 1.9Z"/></svg></span></button>
  </nav>;

  if (summary) return <main className="phone-app"><header className="app-header"><span className="wordmark">GYM<span>AGENT</span></span><span className="today-chip">HOY</span></header><section className="summary-screen"><span className="summary-check">✓</span><p className="section-kicker">ENTRENAMIENTO COMPLETADO</p><h1>Buen trabajo.<br />Ya está hecho.</h1><p className="summary-message">{summary.message}</p><div className="summary-stats"><div><strong>{summary.totalSets}</strong><span>series</span></div><div><strong>{summary.durationMinutes}′</strong><span>minutos</span></div><div><strong>{new Intl.NumberFormat("es-AR").format(summary.totalVolumeKg)}</strong><span>kg movidos</span></div></div><div className="summary-list"><p className="section-kicker">LO QUE HICISTE</p>{summary.exercises.map((item) => <div className="summary-row" key={item.name}><div><strong>{item.name}</strong><small>{item.sets} series {item.improved ? "· mejoraste" : ""}</small></div><span>Próxima vez: {weightLabel(item.nextStartWeightKg)}</span></div>)}</div><button className="button button-primary full-button" onClick={() => { setSummary(null); setPage("today"); }}>Listo</button></section></main>;

  if (page === "coach" && boot) return <main className="phone-app coach-screen"><CoachChat boot={boot} session={session} onSession={(next) => {
    setSession(next);
    void bootAgent().then(setBoot).catch(() => undefined);
  }} onStartTraining={() => setPage("training")} />{bottomNav}</main>;

  if (page === "food" && prefs?.visible.food !== false) return <main className="phone-app food-screen">{mainHeader("Comida")}<FoodScreen />{bottomNav}</main>;

  if (page === "preferences" && prefs) return <main className="phone-app preferences-screen">{mainHeader("Tu pantalla")}<section className="preferences-content"><p className="section-kicker">A TU MANERA</p><h1>Elegí qué querés ver.</h1><p className="preferences-intro">Podés mostrar u ocultar estas partes cuando quieras.</p><div className="preference-list">{VISIBLE_OPTIONS.map((option) => <label className="preference-row" key={option.key}><span><strong>{option.label}</strong><small>{option.description}</small></span><input type="checkbox" checked={option.key === "food" ? prefs.visible.food !== false : Boolean(prefs.visible[option.key])} disabled={prefsSaving} onChange={(event) => void savePreferences({ visible: { [option.key]: event.target.checked } })} /><i /></label>)}</div><div className="plan-settings"><p className="section-kicker">QUÉ TOCA CADA DÍA</p>{DAY_OPTIONS.map((day) => <label className="plan-row" key={day.key}><span>{day.label}</span><select value={prefs.plan[day.key] ?? "rest"} disabled={prefsSaving} onChange={(event) => void savePreferences({ plan: { [day.key]: event.target.value === "rest" ? null : event.target.value as TemplateKey } })}><option value="rest">Descanso</option>{TEMPLATE_OPTIONS.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}</select></label>)}</div><div className="notify-settings"><div><strong>Aviso del entrenamiento</strong><small>Te avisamos cuando toque entrenar.</small></div><label className="switch"><input type="checkbox" checked={prefs.notificationsEnabled} disabled={prefsSaving} onChange={(event) => void savePreferences({ notificationsEnabled: event.target.checked })} /><i /></label></div><label className="notify-time"><span>Hora del aviso</span><input type="time" value={prefs.notifyTime} disabled={prefsSaving} onChange={(event) => void savePreferences({ notifyTime: event.target.value })} /></label>{prefsSaving && <p className="saving-copy">Guardando…</p>}{error && <p className="inline-error">{error}</p>}</section>{bottomNav}</main>;

  if (page === "calendar" && prefs?.visible.calendar) return <main className="phone-app calendar-screen">{mainHeader("Calendario")}<section className="calendar-content"><p className="section-kicker">TU PLAN Y TUS ENTRENAMIENTOS</p><div className="calendar-title-row"><button aria-label="Mes anterior" onClick={() => void moveCalendarMonth(-1)}>‹</button><h1>{monthLabel}</h1><button aria-label="Mes siguiente" onClick={() => void moveCalendarMonth(1)}>›</button></div><div className="calendar-modes"><button className={calendarMode === "list" ? "active" : ""} onClick={() => setCalendarMode("list")}>Lista</button><button className={calendarMode === "month" ? "active" : ""} onClick={() => setCalendarMode("month")}>Mes</button></div>{calendarLoading ? <p className="loading-copy">Cargando calendario…</p> : calendarMode === "list" ? <div className="calendar-list">{calendarDays.map((day) => <CalendarListItem day={day} key={day.date} />)}</div> : <div className="month-grid"><div className="weekday-grid">{["L", "M", "M", "J", "V", "S", "D"].map((label, index) => <span key={`${label}-${index}`}>{label}</span>)}</div><div className="date-grid">{blankCalendarDays.map((blank) => <span className="date-blank" key={blank} />)}{calendarDays.map((day) => <button key={day.date} className={`date-cell ${day.isToday ? "today" : ""} ${day.done ? "done" : ""} ${day.planned ? "planned" : ""}`} onClick={() => setCalendarMode("list")} aria-label={`${day.date}: ${day.done?.title ?? day.plannedTitle ?? "Descanso"}`}><span>{datePart(day.date)}</span>{(day.done || day.planned) && <i />}</button>)}</div><p className="calendar-legend"><span className="legend-plan" /> Planificado <span className="legend-done" /> Entrenado</p></div>}{error && <p className="inline-error">{error}</p>}</section>{bottomNav}</main>;

  if (page === "history" && prefs?.visible.history) return <main className="phone-app history-screen">{mainHeader("Historial")}<section className="history-content"><p className="section-kicker">TUS ENTRENAMIENTOS</p><h1>Lo que venís haciendo.</h1>{historyLoading ? <p className="loading-copy">Cargando tu historial…</p> : history.length ? <div className="calendar-list">{history.map((day) => <div className="history-card" key={day.date}><p className="history-date">{dayLabel(day.date)}</p><strong>{day.title}</strong><div><span>{day.sets} series</span><span>{new Intl.NumberFormat("es-AR").format(day.volumeKg)} kg</span><span>{day.finished ? "Completado" : "En curso"}</span></div></div>)}</div> : <div className="quiet-empty"><p>Tu primer entrenamiento va a aparecer acá.</p></div>}{error && <p className="inline-error">{error}</p>}</section>{bottomNav}</main>;

  if (page === "training" && session && activeExercise) return <main className="phone-app training-screen">
    <header className="app-header"><button className="header-back" onClick={() => setPage("today")} aria-label="Volver a hoy">‹</button><div className="header-title"><span className="wordmark">GYM<span>AGENT</span></span><small>{session.title}</small></div><span className="session-progress-count">{completedSets}/{totalSets}</span></header>
    <div className="session-progress-line"><span style={{ width: `${totalSets ? (completedSets / totalSets) * 100 : 0}%` }} /></div>
    <section className="exercise-screen"><div className="current-step"><p className="section-kicker">EJERCICIO {String(completedExercises + 1).padStart(2, "0")} DE {String(exercises.length).padStart(2, "0")}</p><button className="machine-button" onClick={() => void handleSwap()} disabled={swapping || saving}>{swapping ? "Buscando…" : "Máquina ocupada"}</button></div><p className="muscle-label">{activeExercise.exercise.muscleGroup}</p><h1 className="current-exercise-name">{activeExercise.exercise.name}</h1><p className="previous-record">{activeExercise.previous ? `La última: ${weightLabel(activeExercise.previous.weightKg)} × ${activeExercise.previous.reps}` : "Primera vez con este ejercicio"}</p>
      <div className="set-progress-row"><span>Serie <b>{setNumber}</b> <i>/</i> {activeExercise.targetSets}</span><div className="set-dots">{Array.from({ length: activeExercise.targetSets }, (_, index) => <span key={index} className={index < activeExercise.sets.length ? "set-complete" : index === activeExercise.sets.length ? "set-current" : ""} />)}</div></div>
      <div className="entry-card"><label className="entry-field"><span>PESO <small>kg</small></span><div className="number-control"><button aria-label="Bajar peso" onClick={() => updateEntryDraft("weightKg", String(Math.max(0, Number(weightKg.replace(",", ".")) - 2.5)).replace(".", ","))}>−</button><input inputMode="decimal" aria-label="Peso en kilogramos" value={weightKg} onChange={(event) => updateEntryDraft("weightKg", event.target.value)} /><button aria-label="Subir peso" onClick={() => updateEntryDraft("weightKg", String(Number(weightKg.replace(",", ".")) + 2.5).replace(".", ","))}>+</button></div></label><span className="entry-divider" /><label className="entry-field reps-field"><span>REPETICIONES</span><div className="number-control"><button aria-label="Bajar repeticiones" onClick={() => updateEntryDraft("reps", String(Math.max(1, Number(reps) - 1)))}>−</button><input inputMode="numeric" aria-label="Repeticiones" value={reps} onChange={(event) => updateEntryDraft("reps", event.target.value)} /><button aria-label="Subir repeticiones" onClick={() => updateEntryDraft("reps", String(Number(reps) + 1))}>+</button></div></label></div>
      {visible?.coachTips && coachMessage && <div className="coach-line" role="status"><span>↗</span><p>{coachMessage}</p></div>}{error && <p className="inline-error" role="alert">{error}</p>}
      {!feedbackOpen ? <button className="button button-primary full-button log-button" onClick={() => setFeedbackOpen(true)} disabled={saving || timerRunning}>{saving ? "Guardando…" : "Serie lista"}</button> : <div className="feedback-panel"><p>¿Cómo se sintió?</p><div className="feel-buttons"><button onClick={() => void saveSet("easy")} disabled={saving}>Fácil</button><button onClick={() => void saveSet("ok")} disabled={saving}>Justo</button><button onClick={() => void saveSet("hard")} disabled={saving}>Duro</button></div>{saving && <small>Guardando…</small>}</div>}
      {canShowVoice && <button className="voice-button" onClick={openVoice} disabled={saving}><span className="mic-icon">●</span>Registrar por voz</button>}
    </section>
    {visible?.timer && <section className={`rest-card ${timerRunning ? "resting" : ""}`} aria-label="Descanso"><div className="rest-card-heading"><span>DESCANSO</span><span>{timerRunning ? "RECUPERÁ" : restStarted ? restLeft > 0 ? "EN PAUSA" : "TERMINADO" : "ENTRE SERIES"}</span></div><div className="rest-time">{formatTime(restStarted ? restLeft : activeExercise.restSeconds)}</div><div className="rest-actions">{restStarted ? restLeft > 0 ? <><button onClick={() => setTimerRunning((running) => !running)}>{timerRunning ? "Pausar" : "Reanudar"}</button><button onClick={() => { setRestLeft(0); setRestStarted(false); setTimerRunning(false); }}>Saltear</button></> : <span>Cuando estés, seguí con la próxima serie.</span> : <span>Se ajusta según cómo salió la serie.</span>}</div></section>}
    <details className="remaining-exercises"><summary>Ver rutina completa <span>{completedSets}/{totalSets}</span></summary><div>{exercises.map((exercise, index) => <div className={`compact-exercise ${exercise.id === activeExercise.id ? "current" : ""}`} key={exercise.id}><span>{exercise.sets.length >= exercise.targetSets ? "✓" : String(index + 1).padStart(2, "0")}</span><strong>{exercise.exercise.name}</strong><small>{exercise.sets.length}/{exercise.targetSets}</small></div>)}</div></details>
    {voiceFlow !== "closed" && <VoiceDialog flow={voiceFlow} text={voiceText} entry={voiceEntry} answer={voiceAnswer} error={voiceError} saving={saving} setAnswer={setVoiceAnswer} onAnswer={answerVoiceDetail} onFeel={confirmVoiceEntry} onClose={() => { stopListening.current?.(); setVoiceFlow("closed"); setVoiceError(""); }} />}
  </main>;

  const restDay = Boolean(boot?.brief.isRestDay);
  const doneToday = Boolean(boot?.doneToday);
  return <main className="phone-app today-screen">
    {homeHeader}
    <section className="today-proposal"><p className="day-label">{activeDateLabel}</p><h1>{doneToday ? "Hoy ya entrenaste." : boot?.brief.title}</h1><p className="brief-headline">{boot?.brief.headline}</p></section>
    <section className="week-stats"><div><strong>{boot?.streakDays ?? 0}</strong><span>{boot?.streakDays === 1 ? "día seguido" : "días seguidos"}</span></div><i /><div><strong>{boot?.weekDone ?? 0}<small>/{boot?.weekPlanned ?? 0}</small></strong><span>entrenos esta semana</span></div></section>
    {visible?.coachTips && Boolean(boot?.brief.suggestions.length) && <section className="suggestions-section"><p className="section-kicker">PARA HOY</p>{boot?.brief.suggestions.map((suggestion) => <p className="suggestion-row" key={suggestion.exerciseName}><span>•</span>{suggestion.text}</p>)}</section>}

    {doneToday ? <section className="day-state done-state"><span className="state-check">✓</span><h2>Buen laburo.</h2><p>Por hoy ya está. Mañana seguimos.</p></section> : restDay ? <section className="day-state rest-day-state"><p className="section-kicker">HOY</p><h2>Hoy descansás.</h2><p>Recuperar también es parte del entrenamiento.</p></section> : session ? <section className="today-session-card"><div className="session-summary-top"><span className="session-dot" /> ENTRENAMIENTO DE HOY <span className="session-duration">{exercises.length} ejercicios</span></div><div className="today-exercise-list">{exercises.map((exercise, index) => <div className="today-exercise" key={exercise.id}><span className="exercise-number">{exercise.sets.length >= exercise.targetSets ? "✓" : String(index + 1).padStart(2, "0")}</span><div className="today-exercise-main"><strong>{exercise.exercise.name}</strong><small>{exercise.exercise.muscleGroup}</small></div><span className="today-exercise-target">{exercise.targetSets} × {exercise.targetReps}<small>{weightLabel(exercise.targetWeightKg)}</small></span></div>)}</div><button className="button button-primary full-button start-button" onClick={() => setPage("training")}>{completedSets ? "Seguir entrenamiento" : "Empezar entrenamiento"} <span>→</span></button></section> : <section className="empty-state routine-empty"><span className="empty-dumbbell" aria-hidden="true">—●━━●—</span><p className="section-kicker">TU SESIÓN DE HOY</p><h2>No hay rutinas cargadas</h2><p className="state-copy">Cargá la rutina de hoy y te acompañamos serie a serie.</p><button className="button button-primary full-button" onClick={() => void startToday()} disabled={loading}>{loading ? "Cargando…" : "Cargar la rutina de hoy"} <span>→</span></button></section>}

    {session && !doneToday && !restDay && visible?.voice && voiceSupported && activeExercise && <button className="voice-button home-voice-button" onClick={openVoice}><span className="mic-icon">●</span>Contá lo que hiciste</button>}
    {visible?.calendar && <button className="today-calendar-link" onClick={() => void openCalendar()}>Ver calendario <span>→</span></button>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {bottomNav}
    {voiceFlow !== "closed" && <VoiceDialog flow={voiceFlow} text={voiceText} entry={voiceEntry} answer={voiceAnswer} error={voiceError} saving={saving} setAnswer={setVoiceAnswer} onAnswer={answerVoiceDetail} onFeel={confirmVoiceEntry} onClose={() => { stopListening.current?.(); setVoiceFlow("closed"); setVoiceError(""); }} />}
  </main>;
}

function CalendarListItem({ day }: { day: CalendarDay }) {
  return <article className={`calendar-day-card ${day.isToday ? "today" : ""}`}><div className="calendar-date"><strong>{datePart(day.date)}</strong><span>{new Intl.DateTimeFormat("es-AR", { weekday: "short", month: "short", timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(`${day.date}T12:00:00`))}</span></div><div className="calendar-day-info">{day.done ? <><span className="day-done-label">HECHO</span><strong>{day.done.title}</strong><small>{day.done.sets} series · {new Intl.NumberFormat("es-AR").format(day.done.volumeKg)} kg</small></> : day.planned ? <><span className="day-plan-label">PLAN</span><strong>{day.plannedTitle}</strong><small>{day.isToday ? "Para hoy" : "Planificado"}</small></> : <><strong className="rest-label">Descanso</strong><small>Sin entrenamiento planificado</small></>}</div>{day.isToday && <span className="today-badge">HOY</span>}</article>;
}

function VoiceDialog({ flow, text, entry, answer, error, saving, setAnswer, onAnswer, onFeel, onClose }: { flow: VoiceFlow; text: string; entry: VoiceEntry | null; answer: string; error: string; saving: boolean; setAnswer: (value: string) => void; onAnswer: () => void; onFeel: (feel: Feel) => void; onClose: () => void }) {
  return <div className="dialog-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="voice-dialog" role="dialog" aria-modal="true" aria-labelledby="voice-title"><button className="dialog-close" aria-label="Cerrar" onClick={onClose}>×</button>{flow === "listening" ? <><span className="mic-pulse">●</span><p className="section-kicker">TE ESCUCHO</p><h2 id="voice-title">Contame qué hiciste.</h2><p className="dialog-hint">Por ejemplo: “hice tres series de diez con veinte kilos de press banca”.</p><button className="button button-secondary full-button" onClick={onClose}>Cancelar</button></> : flow === "missing" ? <><p className="section-kicker">UN DATO MÁS</p><h2 id="voice-title">{getMissingQuestion(entry?.missing[0])}</h2><p className="recognized-text">“{text}”</p><input className="voice-answer" value={answer} onChange={(event) => setAnswer(event.target.value)} placeholder={entry?.missing[0] === "weight" ? "Por ejemplo, 20 kg" : entry?.missing[0] === "reps" ? "Por ejemplo, 10" : "Por ejemplo, press banca"} autoFocus /><button className="button button-primary full-button" onClick={onAnswer}>Seguir <span>→</span></button></> : <><p className="section-kicker">ASÍ LO ANOTAMOS</p><h2 id="voice-title">¿Cómo salió?</h2><p className="recognized-text">{entry?.sets} series de {entry?.reps} · {weightLabel(entry?.weightKg ?? 0)} · {entry?.exerciseName}</p><p className="dialog-hint">Elegí una opción y guardamos lo que hiciste.</p><div className="feel-buttons voice-feel-buttons"><button onClick={() => onFeel("easy")} disabled={saving}>Fácil</button><button onClick={() => onFeel("ok")} disabled={saving}>Justo</button><button onClick={() => onFeel("hard")} disabled={saving}>Duro</button></div>{saving && <small className="saving-copy">Guardando…</small>}</>}{error && <p className="inline-error">{error}</p>}</section></div>;
}
