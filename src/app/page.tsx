"use client";

import { supabase } from "@/lib/supabase";
import { useEffect, useRef, useState } from "react";
import CoachChat from "@/components/CoachChat";
import CoachSandbox from "@/components/CoachSandbox";
import AccountAccess, { PENDING_LINK_KEY } from "@/components/AccountAccess";
import DeveloperReset from "@/components/DeveloperReset";
import FoodScreen from "@/components/FoodScreen";
import Landing from "@/components/Landing";
import { BottomNav, featuresOf, TopBar, type AppPage, type Features } from "@/components/AppShell";
import HistoryScreen from "@/components/HistoryScreen";
import RoutineScreen from "@/components/RoutineScreen";
import HomeScreen from "@/components/HomeScreen";
import Tour, { TOUR_KEY } from "@/components/Tour";
import css from "@/components/Structure.module.css";
import { demoRequested, loadDemoHistory } from "@/lib/demo";
import { bootAgent, getCalendar, interpretVoice } from "@/lib/agent";
import { ensureAuth, finishSession, logSet, swapExercise } from "@/lib/gym";
import { saveProfile, setPrefs, showBriefNotification, startSession } from "@/lib/plan";
import { cancelRestNotification, disablePushNotifications, enablePushNotifications, hasDevicePush, pushSupported, scheduleRestNotification } from "@/lib/push";
import { listenHold, logVoiceEntry, speechSupported } from "@/lib/voice";
import type { AgentBoot, CalendarDay, DayKey, Feel, Session, SessionSummary, TemplateKey, UserPrefs, VoiceEntry } from "@/types/gym";

type Page = AppPage;
type Goal = "strength" | "hypertrophy" | "endurance";
type TrainingMode = "weights" | "calisthenics" | "cardio";
type Survey = { name: string; goal: Goal | null; trainingModes?: TrainingMode[]; daysPerWeek: number | null; heightCm: string; weightKg: string; features?: Features };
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
  { key: "coach", label: "Coach", description: "Chat para registrar y pedir rutinas" },
  { key: "food", label: "Registro de comida", description: "Lo que comés y sus nutrientes" },
  { key: "calendar", label: "Calendario", description: "Qué tocó y qué hiciste" },
  { key: "timer", label: "Descanso", description: "Tiempo entre series" },
  { key: "coachTips", label: "Propuestas para hoy", description: "Sugerencias para tu rutina" },
  { key: "history", label: "Historial", description: "Tus entrenamientos anteriores" },
  { key: "voice", label: "Registro por voz", description: "Contá lo que hiciste" },
];
const INITIAL_SURVEY: Survey = { name: "", goal: null, daysPerWeek: null, heightCm: "", weightKg: "", features: { coach: true, food: true, calendar: true, history: true } };
const FEATURE_OPTIONS: { key: keyof Features; title: string; copy: string }[] = [
  { key: "coach", title: "Coach", copy: "Le contás qué hiciste y lo anota. Te arma rutinas." },
  { key: "food", title: "Comida", copy: "Anotás lo que comés y ves calorías y proteínas." },
  { key: "calendar", title: "Calendario", copy: "Qué toca cada día y qué ya hiciste." },
  { key: "history", title: "Historial", copy: "Gráficos de cómo venís." },
];
const SURVEY_STEPS = 7;
const EMPTY_EXERCISES: Session["exercises"] = [];

function weightLabel(value: number) {
  return `${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(value)} kg`;
}
function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
function equipmentName(value?: string) {
  return ({ barbell: "barra", dumbbell: "mancuernas", machine: "máquina", cable: "cable", bodyweight: "peso corporal", bike: "bicicleta" } as Record<string, string>)[value ?? ""] ?? "";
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
  const [coachSandbox, setCoachSandbox] = useState(false);
  const [surveyChecked, setSurveyChecked] = useState(false);
  const [surveyDone, setSurveyDone] = useState(false);
  const [surveyStep, setSurveyStep] = useState(0);
  const [survey, setSurvey] = useState<Survey>(INITIAL_SURVEY);
  const [surveyError, setSurveyError] = useState("");
  const [surveySaving, setSurveySaving] = useState(false);
  const [accountEmail, setAccountEmail] = useState("");
  const [accountPassword, setAccountPassword] = useState("");
  const [accountSubmitted, setAccountSubmitted] = useState(false);
  const [accountNotice, setAccountNotice] = useState("");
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
  const [restEndsAt, setRestEndsAt] = useState<number | null>(null);
  const [restStarted, setRestStarted] = useState(false);
  const [trainingCoachOpen, setTrainingCoachOpen] = useState(false);
  const [warmupMode, setWarmupMode] = useState(false);
  const [swapping, setSwapping] = useState(false);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [calendarDays, setCalendarDays] = useState<CalendarDay[]>([]);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [calendarMode, setCalendarMode] = useState<"list" | "month">("list");
  const [calendarMonth, setCalendarMonth] = useState({ year: 2000, month: 1 });
  const [tourOpen, setTourOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [voiceFlow, setVoiceFlow] = useState<VoiceFlow>("closed");
  const [voiceText, setVoiceText] = useState("");
  const [voiceEntry, setVoiceEntry] = useState<VoiceEntry | null>(null);
  const [voiceAnswer, setVoiceAnswer] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const stopListening = useRef<null | ((cancel?: boolean) => void)>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const now = new Date();
      setCalendarMonth({ year: now.getFullYear(), month: now.getMonth() + 1 });
      try {
        if (new URLSearchParams(window.location.search).get("coach-demo") === "1") {
          setCoachSandbox(true);
          setSurveyChecked(true);
          setSurveyDone(true);
          setLoading(false);
          return;
        }
        // ?nuevo=1: arranca de cero como usuario nuevo (otra sesión anónima, sin los datos anteriores).
        if (new URLSearchParams(window.location.search).get("nuevo") === "1") {
          window.localStorage.clear(); window.sessionStorage.clear();
          void supabase.auth.signOut({ scope: "local" }).finally(() => window.location.replace(window.location.pathname));
          return;
        }
        if (new URLSearchParams(window.location.search).get("reset") === "1") { window.localStorage.removeItem("gym-agent-onboarding-v1"); window.localStorage.removeItem(TOUR_KEY); window.history.replaceState(null, "", window.location.pathname); }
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
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("coach-demo") === "1") return;
    void supabase.auth.getUser().then(({ data }) => {
      if (data.user && !data.user.is_anonymous) {
        setAccountSubmitted(true);
        setAccountNotice("Tu cuenta ya está asociada; el progreso nuevo quedará guardado ahí.");
      }
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (coachSandbox) return;
    if (!surveyChecked || !surveyDone) return;
    let cancelled = false;
    (demoRequested() ? loadDemoHistory() : Promise.resolve()).then(() => bootAgent()).then((result) => {
      if (cancelled) return;
      setBoot(result);
      setSession(result.session);
      if (result.prefs.notificationsEnabled && !hasDevicePush()) void showBriefNotification(result.brief);
    }).catch((cause: unknown) => {
      if (!cancelled) setError(errorText(cause));
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [surveyChecked, surveyDone, bootAttempt, coachSandbox]);

  useEffect(() => {
    if (page !== "calendar" || calendarMode !== "list" || calendarLoading) return;
    document.querySelector(".calendar-day-card.today")?.scrollIntoView({ block: "center" });
  }, [page, calendarMode, calendarLoading, calendarDays]);

  const exercises = session?.exercises ?? EMPTY_EXERCISES;
  const sessionId = session?.id;
  const activeExercise = exercises.find((exercise) => exercise.sets.length < exercise.targetSets) ?? null;
  const noExternalLoad = Boolean(activeExercise && (activeExercise.exercise.modality === "calisthenics" || activeExercise.exercise.modality === "cardio"));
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
    if (!sessionId) return;
    const restore = window.setTimeout(() => {
      try {
        const saved = JSON.parse(window.localStorage.getItem(`gym-agent-rest-${sessionId}`) ?? "null") as { endsAt: number; remaining: number; running: boolean } | null;
        if (!saved) return;
        const remaining = saved.running ? Math.max(0, Math.ceil((saved.endsAt - Date.now()) / 1000)) : saved.remaining;
        setRestLeft(remaining); setRestStarted(true); setTimerRunning(saved.running && remaining > 0);
        setRestEndsAt(saved.running && remaining > 0 ? saved.endsAt : null);
        if (saved.running && remaining === 0) {
          window.localStorage.removeItem(`gym-agent-rest-${sessionId}`);
          if (!hasDevicePush() && typeof Notification !== "undefined" && Notification.permission === "granted") new Notification("Descanso terminado", { body: "Cuando estés, seguí con tu próxima serie." });
        }
      } catch { /* Si el dato local está dañado, el descanso empieza desde cero. */ }
    }, 0);
    return () => window.clearTimeout(restore);
  }, [sessionId]);

  useEffect(() => {
    if (!timerRunning || !restEndsAt) return;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((restEndsAt - Date.now()) / 1000));
      setRestLeft(remaining);
      if (remaining === 0) {
        setTimerRunning(false); setRestEndsAt(null);
        if (sessionId) window.localStorage.removeItem(`gym-agent-rest-${sessionId}`);
        if (sessionId) void cancelRestNotification(sessionId);
        if (!hasDevicePush() && typeof Notification !== "undefined" && Notification.permission === "granted") new Notification("Descanso terminado", { body: "Cuando estés, seguí con tu próxima serie." });
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [timerRunning, restEndsAt, sessionId]);

  function persistRest(remaining: number, running: boolean) {
    if (!session) return;
    const endsAt = running ? Date.now() + remaining * 1000 : 0;
    setRestLeft(remaining); setTimerRunning(running); setRestEndsAt(running ? endsAt : null); setRestStarted(true);
    try { window.localStorage.setItem(`gym-agent-rest-${session.id}`, JSON.stringify({ endsAt, remaining, running })); } catch { /* El reloj sigue funcionando en esta pantalla. */ }
    if (running && remaining > 0) void scheduleRestNotification(session.id, endsAt);
    else void cancelRestNotification(session.id);
  }

  function finishLocally(finalSummary: SessionSummary) {
    setSummary(finalSummary);
    setPage("today");
    setRestLeft(0);
    setTimerRunning(false);
    setRestEndsAt(null);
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

  async function saveSet(feel?: Feel) {
    if (!session || !activeExercise) return;
    const repsValue = Number(reps);
    const noExternalLoad = activeExercise.exercise.modality === "calisthenics" || activeExercise.exercise.modality === "cardio";
    const weightValue = noExternalLoad ? 0 : Number(weightKg.replace(",", "."));
    if (!repsValue || repsValue < 1 || !Number.isFinite(weightValue) || weightValue < 0) {
      setError("Revisá las repeticiones y el peso."); setFeedbackOpen(false); return;
    }
    setSaving(true); setError("");
    try {
      const isWarmup = warmupMode && activeExercise.exercise.modality !== "cardio";
      const result = await logSet({ sessionExerciseId: activeExercise.id, reps: repsValue, weightKg: weightValue, restSeconds: isWarmup ? undefined : activeExercise.restSeconds, feel, isWarmup });
      setSession(result.session);
      const adjustedExercise = result.session.exercises.find((exercise) => exercise.id === activeExercise.id);
      if (adjustedExercise) setEntryDrafts((current) => ({ ...current, [activeExercise.id]: { reps: String(adjustedExercise.targetReps), weightKg: String(adjustedExercise.targetWeightKg).replace(".", ",") } }));
      setCoachMessage(isWarmup ? "Entrada en calor anotada. No cuenta como serie de trabajo." : result.decision.message);
      setFeedbackOpen(false);
      if (isWarmup) { setWarmupMode(false); return; }
      const allDone = result.session.exercises.every((exercise) => exercise.sets.length >= exercise.targetSets);
      if (allDone) {
        finishLocally(await finishSession(result.session.id));
      } else {
        const updated = result.session.exercises.find((exercise) => exercise.id === activeExercise.id);
        const nextRest = updated?.restSeconds ?? result.decision.next?.restSeconds ?? activeExercise.restSeconds;
        persistRest(nextRest, nextRest > 0);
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
      setRestLeft(0); setTimerRunning(false); setRestEndsAt(null); setRestStarted(false);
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

  async function toggleWorkoutNotifications(enabled: boolean) {
    if (!boot) return;
    setPrefsSaving(true); setError("");
    try {
      if (enabled) {
        if (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY) await enablePushNotifications();
        else {
          if (!pushSupported()) throw new Error("Este navegador no permite notificaciones. Probá desde Chrome o instalá la app.");
          const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
          if (permission !== "granted") throw new Error("Necesito permiso para mandarte avisos de entrenamiento.");
        }
      } else await disablePushNotifications();
      const updated = await setPrefs({ notificationsEnabled: enabled });
      setBoot((current) => current ? { ...current, prefs: updated } : current);
    } catch (cause) { setError(errorText(cause)); }
    finally { setPrefsSaving(false); }
  }

  async function openCalendar() {
    if (boot?.prefs.visible.calendar === false) return;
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

  /** Vuelve a mostrar la encuesta y el recorrido. No borra datos guardados. */
  function restartOnboarding() {
    try { window.localStorage.removeItem("gym-agent-onboarding-v1"); window.localStorage.removeItem(TOUR_KEY); } catch { /* sigue igual */ }
    window.location.href = window.location.pathname;
  }

  function navigate(next: Page) {
    if (next === "calendar") void openCalendar(); else setPage(next);
    window.scrollTo(0, 0);
  }

  function openVoice() {
    if (!session || !activeExercise) return;
    setVoiceText(""); setVoiceEntry(null); setVoiceError(""); setVoiceAnswer(""); setVoiceFlow("listening");
    stopListening.current = listenHold((text) => {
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
    if (surveyStep === 0 && !survey.name.trim()) { setSurveyError("Decinos cómo te llamás."); return; }
    if (surveyStep === 1 && !survey.goal) { setSurveyError("Elegí una opción para seguir."); return; }
    if (surveyStep === 2 && !survey.trainingModes?.length) { setSurveyError("Elegí al menos un tipo de entrenamiento."); return; }
    if (surveyStep === 3 && !survey.daysPerWeek) { setSurveyError("Elegí cuántos días pensás venir."); return; }
    if (surveyStep === 4) {
      const height = Number(survey.heightCm); const weight = Number(survey.weightKg.replace(",", "."));
      if (height < 100 || height > 250 || weight < 30 || weight > 350) { setSurveyError("Revisá la altura y el peso."); return; }
    }
    if (surveyStep === 5) {
      if (accountSubmitted) { setSurveyStep(6); return; }
      if (!accountEmail.trim() && !accountPassword) { setSurveyStep(6); return; }
      if (!accountEmail.trim() || !accountPassword) { setSurveyError("Completá email y contraseña, o elegí seguir sin cuenta."); return; }
      if (accountPassword.length < 6) { setSurveyError("La contraseña tiene que tener al menos 6 caracteres."); return; }
      setSurveySaving(true);
      try {
        // El onboarding ocurre antes de cargar el gimnasio, así que todavía puede no
        // existir una sesión anónima que updateUser necesita para vincular el email.
        await ensureAuth();
        const { data: current } = await supabase.auth.getUser();
        if (current.user && !current.user.is_anonymous) {
          setAccountNotice("Ya tenés una cuenta asociada. Seguimos con tus datos.");
          setAccountSubmitted(true); setAccountPassword(""); setSurveyStep(6); return;
        }
        const { data, error: createError } = await supabase.auth.updateUser(
          { email: accountEmail.trim(), password: accountPassword },
          { emailRedirectTo: window.location.origin },
        );
        if (createError) throw createError;
        setAccountPassword(""); setAccountSubmitted(true);
        if (data.user?.email?.toLowerCase() === accountEmail.trim().toLowerCase()) {
          setAccountNotice("Listo, tu cuenta quedó creada y tu progreso va a quedar asociado a ese email.");
        } else {
          window.localStorage.setItem(PENDING_LINK_KEY, "1");
          setAccountNotice("Te mandamos un enlace para confirmar el email. Podés seguir; confirmalo desde este dispositivo para proteger tu progreso.");
        }
        setSurveyStep(6); return;
      } catch (cause) {
        const why = cause instanceof Error ? cause.message : "No pudimos crear tu cuenta.";
        setSurveyError(why.toLowerCase().includes("identity") || why.toLowerCase().includes("manual")
          ? "Supabase todavía no permite vincular esta cuenta. Podés seguir sin cuenta y guardar tu progreso desde Perfil más tarde."
          : why.toLowerCase().includes("failed to fetch")
            ? "No pudimos conectar con el servicio de cuenta. Revisá tu conexión e intentá de nuevo; tus datos del formulario siguen acá."
            : why);
        return;
      } finally { setSurveySaving(false); }
    }
    if (surveyStep < SURVEY_STEPS - 1) { setSurveyStep((step) => step + 1); return; }
    const height = Number(survey.heightCm); const weight = Number(survey.weightKg.replace(",", "."));
    const completed = { ...survey, name: survey.name.trim(), heightCm: String(height), weightKg: String(weight) };
    const features = completed.features ?? INITIAL_SURVEY.features!;
    const days = Math.round(Number(completed.daysPerWeek));
    setSurvey(completed); setSurveySaving(true);
    try {
      await saveProfile({ name: completed.name, goal: completed.goal || null, daysPerWeek: days >= 1 && days <= 7 ? days : null, heightCm: height, weightKg: weight, trainingModes: completed.trainingModes ?? ["weights"] });
      const plan = completed.trainingModes?.includes("weights") === false
        ? Object.fromEntries(DAY_OPTIONS.map(({ key }) => [key, null])) as Partial<Record<DayKey, TemplateKey | null>>
        : undefined;
      await setPrefs({ visible: { ...features, history: features.history }, plan });
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      console.error("No se pudo guardar la encuesta:", why);
      setSurveyError(`No pudimos guardar tus datos (${why.slice(0, 80)}). Probá de nuevo.`);
      return;
    } finally { setSurveySaving(false); }
    setLoading(true);
    try { window.localStorage.setItem("gym-agent-onboarding-v1", JSON.stringify(completed)); } catch { /* Sigue en esta sesión. */ }
    try { if (!window.localStorage.getItem(TOUR_KEY)) setTourOpen(true); } catch { setTourOpen(true); }
    setSurveyDone(true);
  }

  function renderSurvey() {
    const heading = ["¿Cómo te llamás?", "¿Qué querés conseguir?", "¿Qué tipo de entrenamiento hacés?", "¿Cuántos días pensás venir?", "¿Cuánto medís y cuánto pesás?", "Guardá tu progreso", "¿Qué querés usar?"][surveyStep];
    const features = survey.features ?? INITIAL_SURVEY.features!;
    return <main className="phone-app survey-app">
      <header className="app-header"><span className="wordmark">GYM<span>AGENT</span></span><span className="survey-counter">{surveyStep + 1} / {SURVEY_STEPS}</span></header>
      <div className="survey-progress"><span style={{ width: `${((surveyStep + 1) / SURVEY_STEPS) * 100}%` }} /></div>
      <section className="survey-content"><p className="section-kicker">PARA ACOMPAÑARTE MEJOR</p><h1>{heading}</h1>
        {surveyStep === 0 && <input className={css.nameInput} value={survey.name} maxLength={40} autoFocus autoComplete="given-name" placeholder="Tu nombre" aria-label="Tu nombre" onChange={(event) => setSurvey((current) => ({ ...current, name: event.target.value }))} onKeyDown={(event) => { if (event.key === "Enter") void submitSurvey(); }} />}
        {surveyStep === 5 && <div className={css.accountSetup}>
          <p className="preferences-intro">Creá una cuenta para conservar tus rutinas y entrenamientos si cambiás de dispositivo. La contraseña la gestiona Supabase; la app no la guarda.</p>
          {accountSubmitted ? <p className="survey-footnote" role="status">{accountNotice}</p> : <>
            <label className={css.accountField}>Email<input type="email" autoComplete="email" inputMode="email" value={accountEmail} onChange={(event) => setAccountEmail(event.target.value)} placeholder="vos@correo.com" /></label>
            <label className={css.accountField}>Contraseña<input type="password" autoComplete="new-password" minLength={6} value={accountPassword} onChange={(event) => setAccountPassword(event.target.value)} placeholder="Al menos 6 caracteres" /></label>
            <button type="button" className="button button-secondary full-button" disabled={surveySaving} onClick={() => { setSurveyError(""); setAccountEmail(""); setAccountPassword(""); setSurveyStep(6); }}>Ahora no, seguir sin cuenta</button>
          </>}
        </div>}
        {surveyStep === 6 && <div className={css.features}><label className={css.feature}><input type="checkbox" checked disabled /><span><strong>Registrar entrenamientos</strong><small>Siempre incluido: tu rutina, series y pesos.</small></span></label>{FEATURE_OPTIONS.map((option) => <label className={css.feature} key={option.key}><input type="checkbox" checked={features[option.key]} onChange={(event) => setSurvey((current) => ({ ...current, features: { ...features, [option.key]: event.target.checked } }))} /><span><strong>{option.title}</strong><small>{option.copy}</small></span></label>)}</div>}
        {surveyStep === 1 && <div className="choice-list">{([{ value: "strength", title: "Fuerza", copy: "Levantar cada vez más." }, { value: "hypertrophy", title: "Ganar músculo", copy: "Construir masa muscular." }, { value: "endurance", title: "Resistencia", copy: "Aguantar más y cansarte menos." }] as const).map((option) => <button key={option.value} className={`choice-card ${survey.goal === option.value ? "selected" : ""}`} onClick={() => setSurvey((current) => ({ ...current, goal: option.value }))}><span className="choice-radio" /><span><strong>{option.title}</strong><small>{option.copy}</small></span></button>)}</div>}
        {surveyStep === 2 && <><div className="choice-list">{([{ value: "weights", title: "Musculación", copy: "Máquinas, barras y mancuernas." }, { value: "calisthenics", title: "Calistenia", copy: "Ejercicios con tu propio cuerpo." }, { value: "cardio", title: "Cardio", copy: "Correr, bici y actividad aeróbica." }] as const).map((option) => { const selected = survey.trainingModes?.includes(option.value) ?? false; return <button key={option.value} className={`choice-card mode-choice ${selected ? "selected" : ""}`} onClick={() => setSurvey((current) => ({ ...current, trainingModes: selected ? current.trainingModes?.filter((mode) => mode !== option.value) : [...(current.trainingModes ?? []), option.value] }))}><span className="mode-icon" aria-hidden="true">{option.value === "weights" ? <svg viewBox="0 0 24 24"><path d="M4 9v6m4-9v12m8-12v12m4-9v6M8 12h8" /></svg> : option.value === "calisthenics" ? <svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="2"/><path d="m8 12 4-3 4 3m-4-3v7m0 0-4 4m4-4 4 4" /></svg> : <svg viewBox="0 0 24 24"><path d="M4 16a8 8 0 0 1 16 0M12 4v3m-7 1 2 2m12-2-2 2M3 19h18" /></svg>}</span><span><strong>{option.title}</strong><small>{option.copy}</small></span><span className="choice-radio" /></button>; })}</div><p className="survey-footnote">Podés elegir más de una opción.</p></>}
        {surveyStep === 3 && (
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
        {surveyStep === 4 && <div className="measure-fields"><label><span>ALTURA</span><div><input inputMode="numeric" type="number" placeholder="170" value={survey.heightCm} onChange={(event) => setSurvey((current) => ({ ...current, heightCm: event.target.value }))} /><b>cm</b></div></label><label><span>PESO</span><div><input inputMode="decimal" type="number" placeholder="70" value={survey.weightKg} onChange={(event) => setSurvey((current) => ({ ...current, weightKg: event.target.value }))} /><b>kg</b></div></label></div>}
        {surveyError && <p className="inline-error" role="alert">{surveyError}</p>}
        <div className="survey-actions">{surveyStep > 0 && <button className="button button-secondary" disabled={surveySaving} onClick={() => { setSurveyStep((step) => step - 1); setSurveyError(""); }}>Atrás</button>}<button className="button button-primary full-button" disabled={surveySaving} onClick={() => void submitSurvey()}>{surveySaving ? "Guardando…" : surveyStep === SURVEY_STEPS - 1 ? "Empezar" : surveyStep === 5 && accountEmail && accountPassword ? "Crear cuenta y seguir" : "Seguir"} <span aria-hidden="true">→</span></button></div>
        <p className="survey-footnote">{surveyStep === 6 ? "Podés activar o desactivar funciones cuando quieras desde tu perfil." : surveyStep === 5 ? "Podés crear tu cuenta ahora o seguir sin cuenta y hacerlo más tarde." : "Podés cambiar estas opciones cuando quieras."}</p>
      </section>
    </main>;
  }

  if (coachSandbox) return <CoachSandbox />;
  if (!surveyChecked) return <main className="phone-app"><header className="app-header"><span className="wordmark">GYM<span>AGENT</span></span></header><div className="loading-state"><span className="loading-mark" /><p>Un segundo…</p></div></main>;
  if (!surveyDone && !started) return <Landing onStart={() => { setStarted(true); window.scrollTo(0, 0); }} />;
  if (!surveyDone) return renderSurvey();
  if (loading && !boot) return <main className="phone-app"><header className="app-header"><span className="wordmark">GYM<span>AGENT</span></span></header><div className="loading-state"><span className="loading-mark" /><p>Cargando tu día…</p></div></main>;
  if (error && !boot) return <main className="phone-app"><header className="app-header"><span className="wordmark">GYM<span>AGENT</span></span></header><section className="empty-state"><span className="state-icon">!</span><p className="section-kicker">NO PUDIMOS CARGARLO</p><h1>Probemos de nuevo.</h1><p className="state-copy">{error}</p><button className="button button-primary full-button" onClick={() => { setError(""); setLoading(true); setBootAttempt((attempt) => attempt + 1); }}>Reintentar</button></section></main>;

  const prefs = boot?.prefs;
  const monthDate = new Date(calendarMonth.year, calendarMonth.month - 1, 15);
  const monthLabel = new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric" }).format(monthDate);
  const firstWeekday = (new Date(calendarMonth.year, calendarMonth.month - 1, 1).getDay() + 6) % 7;
  const blankCalendarDays = Array.from({ length: firstWeekday }, (_, index) => `blank-${index}`);

  const features = featuresOf(prefs?.visible);
  const userName = prefs?.profile.name ?? (survey.name || null);
  const openProfile = () => { setNameDraft(null); navigate("preferences"); };
  const mainHeader = (title?: string) => <TopBar title={title ? <h1 className="screen-title">{title}</h1> : undefined} name={userName} onProfile={openProfile} />;
  const homeHeader = <TopBar name={userName} onProfile={openProfile} />;
  const bottomNav = <BottomNav page={page} features={features} onNavigate={navigate} />;

  if (summary) return <main className="phone-app"><header className="app-header"><span className="wordmark">GYM<span>AGENT</span></span><span className="today-chip">HOY</span></header><section className="summary-screen"><span className="summary-check">✓</span><p className="section-kicker">ENTRENAMIENTO COMPLETADO</p><h1>Buen trabajo.<br />Ya está hecho.</h1><p className="summary-message">{summary.message}</p><div className="summary-stats"><div><strong>{summary.totalSets}</strong><span>{summary.exercises.every((item) => item.modality === "cardio") ? "actividades" : "series"}</span></div><div><strong>{summary.durationMinutes}′</strong><span>minutos</span></div><div><strong>{summary.exercises.every((item) => item.modality === "cardio") ? `${summary.exercises.reduce((total, item) => total + item.bestReps, 0)}′` : new Intl.NumberFormat("es-AR").format(summary.totalVolumeKg)}</strong><span>{summary.exercises.every((item) => item.modality === "cardio") ? "actividad" : "kg movidos"}</span></div></div><div className="summary-list"><p className="section-kicker">LO QUE HICISTE</p>{summary.exercises.map((item) => <div className="summary-row" key={item.name}><div><strong>{item.name}</strong><small>{item.modality === "cardio" ? `${item.bestReps} min` : item.modality === "calisthenics" ? `${item.bestReps} repeticiones` : `${item.sets} series ${item.improved ? "· mejoraste" : ""}`}</small></div><span>{item.modality === "cardio" ? `Próxima vez: ${item.nextTargetReps} min` : item.modality === "calisthenics" ? `Próxima vez: ${item.nextTargetReps} repeticiones` : `Próxima vez: ${weightLabel(item.nextStartWeightKg)}`}</span></div>)}</div><button className="button button-primary full-button" onClick={() => { setSummary(null); setPage("today"); }}>Listo</button></section></main>;

  if (page === "coach" && boot && features.coach) return <main className={`phone-app coach-screen ${css.coachPage}`}><CoachChat boot={boot} session={session} onSession={(next) => {
    setSession(next);
    void bootAgent().then(setBoot).catch(() => undefined);
  }} onViewRoutine={() => navigate("routine")} />{bottomNav}</main>;

  if (page === "routine") return <main className="phone-app routine-screen">{mainHeader("Mi rutina")}<RoutineScreen todaySession={session} allowedModes={prefs?.profile.trainingModes ?? ["weights"]} onCoach={features.coach ? () => navigate("coach") : undefined} />{bottomNav}</main>;
  if (page === "food" && features.food) return <main className="phone-app food-screen">{mainHeader("Comida")}<FoodScreen />{bottomNav}</main>;

  if (page === "preferences" && prefs) return <main className="phone-app preferences-screen"><TopBar title={<h1 className="screen-title">Tu perfil</h1>} name={userName} onProfile={openProfile} onBack={() => navigate("today")} /><section className="preferences-content"><label className={css.nameRow}><span>Tu nombre</span><input value={nameDraft ?? userName ?? ""} maxLength={40} onChange={(event) => setNameDraft(event.target.value)} onBlur={() => { if (nameDraft !== null && nameDraft.trim() !== (userName ?? "")) void saveProfile({ name: nameDraft }).then((updated) => setBoot((current) => current ? { ...current, prefs: updated } : current)).catch((cause) => setError(errorText(cause))); }} /></label><AccountAccess /><DeveloperReset /><p className="section-kicker">A TU MANERA</p><h1>Elegí qué querés ver.</h1><p className="preferences-intro">Podés mostrar u ocultar estas partes cuando quieras.</p><div className="preference-list">{VISIBLE_OPTIONS.map((option) => <label className="preference-row" key={option.key}><span><strong>{option.label}</strong><small>{option.description}</small></span><input type="checkbox" checked={prefs.visible[option.key] !== false} disabled={prefsSaving} onChange={(event) => void savePreferences({ visible: { [option.key]: event.target.checked } })} /><i /></label>)}</div><div className="plan-settings"><p className="section-kicker">QUÉ TOCA CADA DÍA</p>{DAY_OPTIONS.map((day) => <label className="plan-row" key={day.key}><span>{day.label}</span><select value={prefs.plan[day.key] ?? "rest"} disabled={prefsSaving} onChange={(event) => void savePreferences({ plan: { [day.key]: event.target.value === "rest" ? null : event.target.value as TemplateKey } })}><option value="rest">Descanso</option>{TEMPLATE_OPTIONS.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}</select></label>)}</div><div className="notify-settings"><div><strong>Aviso del entrenamiento</strong><small>{process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ? "Te avisamos a la hora elegida, incluso con la app cerrada." : "Aviso cuando abras la app. Falta activar Push en segundo plano."}</small></div><label className="switch"><input type="checkbox" checked={prefs.notificationsEnabled} disabled={prefsSaving} onChange={(event) => void toggleWorkoutNotifications(event.target.checked)} /><i /></label></div><label className="notify-time"><span>Hora del aviso</span><input type="time" value={prefs.notifyTime} disabled={prefsSaving} onChange={(event) => void savePreferences({ notifyTime: event.target.value })} /></label><button className={`button button-secondary full-button ${css.tourAgain}`} onClick={() => { navigate("today"); setTourOpen(true); }}>Ver el recorrido de nuevo</button><button className={`button button-secondary full-button ${css.tourAgain}`} onClick={restartOnboarding}>Hacer la encuesta de nuevo</button><p className="survey-footnote">Tus entrenamientos y comidas no se borran.</p>{prefsSaving && <p className="saving-copy">Guardando…</p>}{error && <p className="inline-error">{error}</p>}</section>{bottomNav}</main>;

  if (page === "calendar" && features.calendar) return <main className="phone-app calendar-screen">{mainHeader("Calendario")}<section className="calendar-content"><p className="section-kicker">TU PLAN Y TUS ENTRENAMIENTOS</p><div className="calendar-title-row"><button aria-label="Mes anterior" onClick={() => void moveCalendarMonth(-1)}>‹</button><h1>{monthLabel}</h1><button aria-label="Mes siguiente" onClick={() => void moveCalendarMonth(1)}>›</button></div><div className="calendar-modes"><button className={calendarMode === "list" ? "active" : ""} onClick={() => setCalendarMode("list")}>Lista</button><button className={calendarMode === "month" ? "active" : ""} onClick={() => setCalendarMode("month")}>Mes</button></div>{calendarLoading ? <p className="loading-copy">Cargando calendario…</p> : calendarMode === "list" ? <div className="calendar-list">{calendarDays.map((day) => <CalendarListItem day={day} key={day.date} />)}</div> : <div className="month-grid"><div className="weekday-grid">{["L", "M", "M", "J", "V", "S", "D"].map((label, index) => <span key={`${label}-${index}`}>{label}</span>)}</div><div className="date-grid">{blankCalendarDays.map((blank) => <span className="date-blank" key={blank} />)}{calendarDays.map((day) => <button key={day.date} className={`date-cell ${day.isToday ? "today" : ""} ${day.done ? "done" : ""} ${day.planned ? "planned" : ""}`} onClick={() => setCalendarMode("list")} aria-label={`${day.date}: ${day.done?.title ?? day.plannedTitle ?? "Descanso"}`}><span>{datePart(day.date)}</span>{(day.done || day.planned) && <i />}</button>)}</div><p className="calendar-legend"><span className="legend-plan" /> Planificado <span className="legend-done" /> Entrenado</p></div>}{error && <p className="inline-error">{error}</p>}</section>{bottomNav}</main>;

  if (page === "history" && features.history) return <main className="phone-app history-screen">{mainHeader("Historial")}<HistoryScreen showFood={features.food} />{bottomNav}</main>;

  if (page === "training" && session && activeExercise) return <main className="phone-app training-screen">
    <header className="app-header"><button className="header-back" onClick={() => navigate("today")} aria-label="Volver a hoy">‹</button><div className="header-title"><span className="wordmark">GYM<span>AGENT</span></span><small>{session.title}</small></div><span className="session-progress-count">{completedSets}/{totalSets}</span></header>
    <div className="session-progress-line"><span style={{ width: `${totalSets ? (completedSets / totalSets) * 100 : 0}%` }} /></div>
      <section className="exercise-screen"><div className="current-step"><p className="section-kicker">EJERCICIO {String(completedExercises + 1).padStart(2, "0")} DE {String(exercises.length).padStart(2, "0")}</p><button className="machine-button" onClick={() => void handleSwap()} disabled={swapping || saving}>{swapping ? "Buscando…" : "Máquina ocupada"}</button></div><p className="muscle-label">{activeExercise.exercise.muscleGroup}{equipmentName(activeExercise.exercise.equipment) ? ` · ${equipmentName(activeExercise.exercise.equipment)}` : ""}</p><h1 className="current-exercise-name">{activeExercise.exercise.name}</h1><p className="previous-record">{activeExercise.previous ? activeExercise.exercise.modality === "cardio" ? `La última vez: ${activeExercise.previous.reps} min` : noExternalLoad ? `La última vez: ${activeExercise.previous.reps} repeticiones` : `La última: ${weightLabel(activeExercise.previous.weightKg)} × ${activeExercise.previous.reps}` : "Primera vez con este ejercicio"}</p>
      <div className="set-progress-row"><span>{activeExercise.exercise.modality === "cardio" ? "Actividad" : "Serie"} <b>{setNumber}</b> <i>/</i> {activeExercise.targetSets}</span><div className="set-dots">{Array.from({ length: activeExercise.targetSets }, (_, index) => <span key={index} className={index < activeExercise.sets.length ? "set-complete" : index === activeExercise.sets.length ? "set-current" : ""} />)}</div></div>
      <div className={`entry-card ${noExternalLoad ? "bodyweight-entry" : ""}`}>{!noExternalLoad && <><label className="entry-field"><span>PESO <small>kg</small></span><div className="number-control"><button aria-label="Bajar peso" onClick={() => updateEntryDraft("weightKg", String(Math.max(0, Number(weightKg.replace(",", ".")) - 2.5)).replace(".", ","))}>−</button><input inputMode="decimal" aria-label="Peso en kilogramos" value={weightKg} onChange={(event) => updateEntryDraft("weightKg", event.target.value)} /><button aria-label="Subir peso" onClick={() => updateEntryDraft("weightKg", String(Number(weightKg.replace(",", ".")) + 2.5).replace(".", ","))}>+</button></div></label><span className="entry-divider" /></>}<label className="entry-field reps-field"><span>{activeExercise.exercise.modality === "cardio" ? "DURACIÓN (MIN)" : "REPETICIONES"}</span><div className="number-control"><button aria-label={activeExercise.exercise.modality === "cardio" ? "Restar un minuto" : "Bajar repeticiones"} onClick={() => updateEntryDraft("reps", String(Math.max(1, Number(reps) - 1)))}>−</button><input inputMode="numeric" aria-label={activeExercise.exercise.modality === "cardio" ? "Duración en minutos" : "Repeticiones"} value={reps} onChange={(event) => updateEntryDraft("reps", event.target.value)} /><button aria-label={activeExercise.exercise.modality === "cardio" ? "Sumar un minuto" : "Subir repeticiones"} onClick={() => updateEntryDraft("reps", String(Number(reps) + 1))}>+</button></div></label></div>
      {visible?.coachTips && coachMessage && <div className="coach-line" role="status"><span>↗</span><p>{coachMessage}</p></div>}{error && <p className="inline-error" role="alert">{error}</p>}
      {activeExercise.exercise.modality !== "cardio" && <button className={`warmup-toggle ${warmupMode ? "active" : ""}`} onClick={() => setWarmupMode((warmup) => !warmup)} disabled={saving}>{warmupMode ? "Entrada en calor activada" : "Esto es una entrada en calor"}</button>}
      {!feedbackOpen ? <><button className="button button-primary full-button log-button" onClick={() => void saveSet()} disabled={saving || timerRunning}>{saving ? "Guardando…" : warmupMode ? "Registrar entrada en calor" : activeExercise.exercise.modality === "cardio" ? "Registrar actividad" : "Registrar serie"}</button>{!warmupMode && activeExercise.exercise.modality !== "cardio" && <button className="effort-link" onClick={() => setFeedbackOpen(true)} disabled={saving}>Decir cómo me fue (opcional)</button>}</> : <div className="feedback-panel"><p>¿Cómo se sintió? (opcional)</p><div className="feel-buttons"><button onClick={() => void saveSet("easy")} disabled={saving}>Fácil</button><button onClick={() => void saveSet("ok")} disabled={saving}>Justo</button><button onClick={() => void saveSet("hard")} disabled={saving}>Duro</button></div><button className="effort-skip" onClick={() => { setFeedbackOpen(false); void saveSet(); }} disabled={saving}>Registrar sin responder</button>{saving && <small>Guardando…</small>}</div>}
      {canShowVoice && <button className="voice-button" onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); openVoice(); }} onPointerUp={() => { stopListening.current?.(); stopListening.current = null; }} onPointerCancel={() => { stopListening.current?.(true); stopListening.current = null; setVoiceFlow("closed"); }} disabled={saving}><span className="mic-icon">●</span>Mantené apretado para hablar</button>}
    </section>
    {visible?.timer && <section className={`rest-card ${timerRunning ? "resting" : ""}`} aria-label="Descanso"><div className="rest-card-heading"><span>DESCANSO</span><span>{timerRunning ? "RECUPERÁ" : restStarted ? restLeft > 0 ? "EN PAUSA" : "TERMINADO" : "ENTRE SERIES"}</span></div><div className="rest-time">{formatTime(restStarted ? restLeft : activeExercise.restSeconds)}</div><div className="rest-actions">{restStarted ? restLeft > 0 ? <><button onClick={() => persistRest(restLeft, !timerRunning)}>{timerRunning ? "Pausar" : "Reanudar"}</button><button onClick={() => { setRestLeft(0); setRestStarted(false); setTimerRunning(false); setRestEndsAt(null); if (session) window.localStorage.removeItem(`gym-agent-rest-${session.id}`); }}>Saltear</button></> : <span>Cuando estés, seguí con la próxima serie.</span> : <button onClick={() => persistRest(activeExercise.restSeconds, true)}>Empezar descanso</button>}</div><button className="rest-notification" onClick={() => { if (typeof Notification === "undefined") { setError("Este navegador no permite avisos de descanso."); return; } void Notification.requestPermission().then((permission) => { if (permission === "denied") setError("Los avisos están bloqueados en la configuración del navegador."); }); }}>Activar aviso al terminar</button></section>}
    <details className="remaining-exercises"><summary>Ver rutina completa <span>{completedSets}/{totalSets}</span></summary><div>{exercises.map((exercise, index) => <div className={`compact-exercise ${exercise.id === activeExercise.id ? "current" : ""}`} key={exercise.id}><span>{exercise.sets.length >= exercise.targetSets ? "✓" : String(index + 1).padStart(2, "0")}</span><strong>{exercise.exercise.name}</strong><small>{exercise.sets.length}/{exercise.targetSets}</small></div>)}</div></details>
    {voiceFlow !== "closed" && <VoiceDialog flow={voiceFlow} text={voiceText} entry={voiceEntry} answer={voiceAnswer} error={voiceError} saving={saving} setAnswer={setVoiceAnswer} onAnswer={answerVoiceDetail} onFeel={confirmVoiceEntry} onClose={() => { stopListening.current?.(); setVoiceFlow("closed"); setVoiceError(""); }} />}
    {boot?.prefs.visible.coach !== false && <><button className="training-coach-launcher" onClick={() => setTrainingCoachOpen((open) => !open)} aria-expanded={trainingCoachOpen} aria-label={trainingCoachOpen ? "Cerrar coach" : "Hablar con el coach"}>{trainingCoachOpen ? "×" : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4V5Z"/><path d="M8 10h8M8 13h5"/></svg>}</button>{trainingCoachOpen && boot && <section className="training-coach-panel" aria-label="Coach de esta sesión"><header><strong>Coach de esta sesión</strong><button onClick={() => setTrainingCoachOpen(false)} aria-label="Cerrar coach">×</button></header><CoachChat boot={boot} session={session} onSession={(next) => { setSession(next); void bootAgent().then(setBoot).catch(() => undefined); }} onStartTraining={() => setTrainingCoachOpen(false)} onRestTimer={(seconds) => persistRest(seconds, true)} conversationScope={session.id} /></section>}</>}
  </main>;

  return <main className="phone-app today-screen">
    {homeHeader}
    {boot && <HomeScreen boot={boot} session={session} name={userName} features={features} busy={loading} onLoadRoutine={() => void startToday()} onTrain={() => navigate("training")} onNavigate={navigate} />}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {bottomNav}
    {tourOpen && boot && !loading && <Tour features={features} onDone={() => setTourOpen(false)} />}
  </main>;
}

function CalendarListItem({ day }: { day: CalendarDay }) {
  return <article className={`calendar-day-card ${day.isToday ? "today" : ""}`}><div className="calendar-date"><strong>{datePart(day.date)}</strong><span>{new Intl.DateTimeFormat("es-AR", { weekday: "short", month: "short", timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(`${day.date}T12:00:00`))}</span></div><div className="calendar-day-info">{day.done ? <><span className="day-done-label">HECHO</span><strong>{day.done.title}</strong><small>{day.done.sets} series · {new Intl.NumberFormat("es-AR").format(day.done.volumeKg)} kg</small></> : day.planned ? <><span className="day-plan-label">PLAN</span><strong>{day.plannedTitle}</strong><small>{day.isToday ? "Para hoy" : "Planificado"}</small></> : <><strong className="rest-label">Descanso</strong><small>Sin entrenamiento planificado</small></>}</div>{day.isToday && <span className="today-badge">HOY</span>}</article>;
}

function VoiceDialog({ flow, text, entry, answer, error, saving, setAnswer, onAnswer, onFeel, onClose }: { flow: VoiceFlow; text: string; entry: VoiceEntry | null; answer: string; error: string; saving: boolean; setAnswer: (value: string) => void; onAnswer: () => void; onFeel: (feel: Feel) => void; onClose: () => void }) {
  return <div className="dialog-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="voice-dialog" role="dialog" aria-modal="true" aria-labelledby="voice-title"><button className="dialog-close" aria-label="Cerrar" onClick={onClose}>×</button>{flow === "listening" ? <><span className="mic-pulse">●</span><p className="section-kicker">TE ESCUCHO</p><h2 id="voice-title">Contame qué hiciste.</h2><p className="dialog-hint">Por ejemplo: “hice tres series de diez con veinte kilos de press banca”.</p><button className="button button-secondary full-button" onClick={onClose}>Cancelar</button></> : flow === "missing" ? <><p className="section-kicker">UN DATO MÁS</p><h2 id="voice-title">{getMissingQuestion(entry?.missing[0])}</h2><p className="recognized-text">“{text}”</p><input className="voice-answer" value={answer} onChange={(event) => setAnswer(event.target.value)} placeholder={entry?.missing[0] === "weight" ? "Por ejemplo, 20 kg" : entry?.missing[0] === "reps" ? "Por ejemplo, 10" : "Por ejemplo, press banca"} autoFocus /><button className="button button-primary full-button" onClick={onAnswer}>Seguir <span>→</span></button></> : <><p className="section-kicker">ASÍ LO ANOTAMOS</p><h2 id="voice-title">¿Cómo salió?</h2><p className="recognized-text">{entry?.sets} series de {entry?.reps} · {weightLabel(entry?.weightKg ?? 0)} · {entry?.exerciseName}</p><p className="dialog-hint">Elegí una opción y guardamos lo que hiciste.</p><div className="feel-buttons voice-feel-buttons"><button onClick={() => onFeel("easy")} disabled={saving}>Fácil</button><button onClick={() => onFeel("ok")} disabled={saving}>Justo</button><button onClick={() => onFeel("hard")} disabled={saving}>Duro</button></div>{saving && <small className="saving-copy">Guardando…</small>}</>}{error && <p className="inline-error">{error}</p>}</section></div>;
}
