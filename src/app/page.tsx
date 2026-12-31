"use client";

import { dayStats } from "@/lib/effort";
import { nowDate } from "@/lib/clock";
import { supabase } from "@/lib/supabase";
import { currentSessionExercise, isStuckSession } from "@/lib/adaptive";
import { activateExercise, recordPerformed, resolvePerformed, setWarmupDone } from "@/lib/adaptive-session";
import RouteTracker from "@/components/RouteTracker";
import type { RideResult } from "@/components/RouteTracker";
import { readRide, ROUTE_EXERCISE, routeKindOf } from "@/lib/route";
import type { RouteKind } from "@/lib/route";
import { clearConversation } from "@/lib/chat-store";
import { closeWorkout, savedRoutineText } from "@/lib/workout-close";
import ProfileGym from "@/components/ProfileGym";
import StaffScreen from "@/components/StaffScreen";
import TrainingScreen from "@/components/TrainingScreen";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import ClassesScreen from "@/components/ClassesScreen";
import CoachChat from "@/components/CoachChat";
import AccountAccess from "@/components/AccountAccess";
import Register from "@/components/Register";
import { accountName, hasAccount } from "@/lib/account";
import FoodScreen from "@/components/FoodScreen";
import Landing from "@/components/Landing";
import { BottomNav, featuresOf, TopBar, type AppPage, type Features } from "@/components/AppShell";
import HistoryScreen from "@/components/HistoryScreen";
import RoutineScreen from "@/components/RoutineScreen";
import HomeScreen from "@/components/HomeScreen";
import Tour, { TOUR_KEY } from "@/components/Tour";
import css from "@/components/Structure.module.css";
import { demoRequested, loadDemoHistory } from "@/lib/demo";
import { bootAgent, getCalendar } from "@/lib/agent";
import { loadSession, logSet, rateLastSet, summarize, swapExercise } from "@/lib/gym";
import { getPrefs, itemsForDate, saveProfile, setPrefs, showBriefNotification, startSession } from "@/lib/plan";
import { routineToToday } from "@/lib/routines";
import { cancelRestNotification, disablePushNotifications, enablePushNotifications, hasDevicePush, restoreDevicePush, scheduleRestNotification, showRestDone } from "@/lib/push";
import DayProposals, { pendingCount, type Notices } from "@/components/DayProposals";
import DaySheet from "@/components/DaySheet";
import { InstallApp, TestAlert } from "@/components/RestBar";
import TestAccount from "@/components/TestAccount";
import { applySteps, getDayProposals, markProposalsSeen, markShown, proposalsSeen, shownTips } from "@/lib/day-plan";
import { MAX_PER_DAY, pickForDay } from "@/lib/progression";
import { argDate } from "@/lib/schedule-model";
import { getProposal } from "@/lib/proposals";
import type { AgentBoot, CalendarDay, DayKey, Session, SessionExercise, SessionSummary, TemplateKey, UserPrefs } from "@/types/gym";

/** Entró desde el enlace de "Olvidé mi contraseña". Se mira al cargar: Supabase limpia la dirección enseguida. */
const RECOVERING = typeof window !== "undefined" && window.location.hash.includes("type=recovery");

type Page = AppPage;
type Goal = "strength" | "hypertrophy" | "endurance";
type TrainingMode = "weights" | "calisthenics" | "cardio";
type Survey = { name: string; goal: Goal | null; trainingModes?: TrainingMode[]; daysPerWeek: number | null; heightCm: string; weightKg: string; features?: Features };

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
  { key: "coachTips", label: "Mejoras del coach", description: "Te avisa cuándo conviene subir. Como mucho dos por día" },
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
const SURVEY_STEPS = 6;
function weightLabel(value: number) {
  return `${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(value)} kg`;
}
function errorText(error: unknown) {
  return error instanceof Error ? error.message : "No pudimos cargarlo. Probá de nuevo.";
}
function datePart(date: string) { return Number(date.slice(8, 10)); }

export default function Home() {
  const [surveyChecked, setSurveyChecked] = useState(false);
  const [surveyDone, setSurveyDone] = useState(false);
  const [registered, setRegistered] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [surveyStep, setSurveyStep] = useState(0);
  // Quien eligió su nombre al crear la cuenta empieza la encuesta en la segunda pregunta.
  const [named, setNamed] = useState(false);
  const skipName = (name: string) => { if (!name) return; setNamed(true); setSurveyStep(1); setSurvey((current) => ({ ...current, name })); };
  const [survey, setSurvey] = useState<Survey>(INITIAL_SURVEY);
  const [surveyError, setSurveyError] = useState("");
  const [surveySaving, setSurveySaving] = useState(false);
  const [boot, setBoot] = useState<AgentBoot | null>(null);
  const [bootAttempt, setBootAttempt] = useState(0);
  const [session, setSession] = useState<Session | null>(null);
  const [ride, setRide] = useState<RouteKind | null>(null);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [page, setPage] = useState<Page>("today");
  const [started, setStarted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [coachMessage, setCoachMessage] = useState("");
  const [restLeft, setRestLeft] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);
  const [restEndsAt, setRestEndsAt] = useState<number | null>(null);
  const [restStarted, setRestStarted] = useState(false);
  const [trainingCoachOpen, setTrainingCoachOpen] = useState(false);
  const [coachVoiceMessage, setCoachVoiceMessage] = useState<{ id: number; text: string } | undefined>();
  const [alertsOn, setAlertsOn] = useState(false);
  const sound = useRef<AudioContext | null>(null);
  const [notices, setNotices] = useState<Notices>({ tips: null, change: null });
  const [noticesOpen, setNoticesOpen] = useState(false);
  const [, refreshBell] = useState(0);
  const [openDay, setOpenDay] = useState<CalendarDay | null>(null);
  const offeredRides = useRef<Set<string>>(new Set());
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [calendarDays, setCalendarDays] = useState<CalendarDay[]>([]);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [calendarMode, setCalendarMode] = useState<"list" | "month">("list");
  const [calendarMonth, setCalendarMonth] = useState({ year: 2000, month: 1 });
  const [tourOpen, setTourOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const now = nowDate();
      setCalendarMonth({ year: now.getFullYear(), month: now.getMonth() + 1 });
      try {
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
      setRecovering(RECOVERING);
      void hasAccount().then(async (has) => { if (has) skipName(await accountName()); setRegistered(has); }).catch(() => undefined).finally(() => setSurveyChecked(true));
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
      // Una salida a medio hacer vuelve a abrirse sola.
      const unfinished = readRide("app");
      if (unfinished) setRide(unfinished.kind); else if (readRide("chat")) setPage("coach");
      const target = new URLSearchParams(window.location.search).get("page");
      if (target === "gym" || target === "classes" || (target === "training" && result.session)) { setPage(target); window.history.replaceState(null, "", window.location.pathname); }
      if (result.prefs.notificationsEnabled && !hasDevicePush()) void showBriefNotification(result.brief);
    }).catch((cause: unknown) => {
      if (!cancelled) setError(errorText(cause));
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [surveyChecked, surveyDone, bootAttempt]);

  useEffect(() => {
    if (page !== "calendar" || calendarMode !== "list" || calendarLoading) return;
    document.querySelector(".calendar-day-card.today")?.scrollIntoView({ block: "center" });
  }, [page, calendarMode, calendarLoading, calendarDays]);

  // Si ya había dado permiso, este celular vuelve a quedar anotado para los avisos.
  const loaded = Boolean(boot);
  useEffect(() => {
    if (!loaded) return;
    let alive = true;
    restoreDevicePush().then((on) => { if (alive) setAlertsOn(on); }).catch(() => undefined);
    return () => { alive = false; };
  }, [loaded]);

  const sessionId = session?.id;
  /** Qué puede mejorar hoy: como mucho dos cosas, y no todos los días. Se avisa al entrar y antes de la primera serie. */
  const loadProposals = useEffectEvent(async (alive: () => boolean) => {
    const none: Notices = { tips: null, change: null };
    if (!boot || boot.doneToday || boot.prefs.visible.coachTips === false) { setNotices(none); return; }
    const hasPlan = Object.values(boot.prefs.plan).some(Boolean) || Object.values(boot.prefs.activityHabits).some(Boolean);
    if (!session && boot.brief.isRestDay && hasPlan) { setNotices(none); return; }
    const found = await getDayProposals(await itemsForDate(boot.brief.date, boot.prefs), session);
    // Los cambios de rutina entran en el mismo tope del día.
    const idea = found.items.length < MAX_PER_DAY ? await getProposal().catch(() => null) : null, key = idea ? `rutina:${idea.id}` : "";
    const change = idea && pickForDay([{ exerciseId: key, waited: 0 }], await shownTips(), boot.brief.date).length ? idea : null;
    if (!alive()) return;
    applySteps(found.steps);
    const next: Notices = { tips: found.items.length ? found : null, change };
    setNotices(next);
    const asked = new URLSearchParams(window.location.search).get("page") === "proposals";
    if (asked) window.history.replaceState(null, "", window.location.pathname);
    void markShown([...found.items.map((p) => p.exerciseId), ...(change ? [key] : [])]).catch(() => undefined);
    if (asked) { setNoticesOpen(true); return; }
    if (!pendingCount(next) || session?.exercises.some((e) => e.sets.length)) return;
    if (!proposalsSeen() && page === "today" && !tourOpen && !ride) setNoticesOpen(true);
  });
  useEffect(() => {
    if (!loaded || loading) return;
    let alive = true;
    const timer = window.setTimeout(() => void loadProposals(() => alive).catch(() => undefined), 0);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [loaded, loading, sessionId, tourOpen]);
  const visible = boot?.prefs.visible;

  /** Correr y bici al aire libre abren el mapa solos, una vez. Si lo cierra, no insiste. */
  function offerRide(current: Session | null) {
    const exercise = currentSessionExercise(current), kind = routeKindOf(exercise?.exercise.name);
    if (!exercise || !kind || exercise.sets.length || offeredRides.current.has(exercise.id)) return;
    offeredRides.current.add(exercise.id); setTrainingCoachOpen(false); setRide(kind);
  }

  useEffect(() => {
    if (!sessionId) return;
    const restore = window.setTimeout(() => {
      try {
        const saved = JSON.parse(window.localStorage.getItem(`gym-agent-rest-${sessionId}`) ?? "null") as { endsAt: number; remaining: number; running: boolean } | null;
        if (!saved) return;
        const remaining = saved.running ? Math.max(0, Math.ceil((saved.endsAt - Date.now()) / 1000)) : saved.remaining;
        setRestLeft(remaining); setRestStarted(remaining > 0); setTimerRunning(saved.running && remaining > 0);
        setRestEndsAt(saved.running && remaining > 0 ? saved.endsAt : null);
        if (saved.running && remaining === 0) {
          window.localStorage.removeItem(`gym-agent-rest-${sessionId}`);
        }
      } catch { /* Si el dato local está dañado, el descanso empieza desde cero. */ }
    }, 0);
    return () => window.clearTimeout(restore);
  }, [sessionId]);

  const restFinished = useEffectEvent(() => {
    navigator.vibrate?.([250, 120, 250]);
    beep(sound.current);
    void showRestDone().catch(() => undefined);
  });

  useEffect(() => {
    if (!timerRunning || !restEndsAt) return;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((restEndsAt - Date.now()) / 1000));
      setRestLeft(remaining);
      if (remaining === 0) {
        setTimerRunning(false); setRestEndsAt(null);
        if (sessionId) window.localStorage.removeItem(`gym-agent-rest-${sessionId}`);
        // Con la app a la vista avisa ella; en segundo plano, o si volvió tarde, ya se encarga el servidor.
        const late = Date.now() - restEndsAt > 5000;
        if (document.visibilityState === "visible" || !hasDevicePush()) {
          if (sessionId) void cancelRestNotification(sessionId);
          if (!late) restFinished();
        }
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [timerRunning, restEndsAt, sessionId]);

  function persistRest(remaining: number, running: boolean, current = session) {
    if (!current) return;
    const session = current;
    if (running) unlockSound();
    const endsAt = running ? Date.now() + remaining * 1000 : 0;
    setRestLeft(remaining); setTimerRunning(running); setRestEndsAt(running ? endsAt : null); setRestStarted(true);
    try { window.localStorage.setItem(`gym-agent-rest-${session.id}`, JSON.stringify({ endsAt, remaining, running })); } catch { /* El reloj sigue funcionando en esta pantalla. */ }
    if (running && remaining > 0) void scheduleRestNotification(session.id, endsAt);
    else void cancelRestNotification(session.id);
  }

  function resetRest() {
    setRestLeft(0); setTimerRunning(false); setRestEndsAt(null); setRestStarted(false);
    if (!sessionId) return;
    try { window.localStorage.removeItem(`gym-agent-rest-${sessionId}`); } catch { /* sin acción */ }
    void cancelRestNotification(sessionId);
  }

  /** iPhone y Android solo dejan sonar si el audio se habilitó con un toque. */
  function unlockSound() {
    try { sound.current ??= new AudioContext(); void sound.current.resume(); } catch { /* Sin sonido, el reloj sigue igual. */ }
  }

  /** Recibe la sesión nueva, venga de los botones o del coach. Si hay una serie más, arranca el descanso. */
  function applySession(next: Session | null) {
    const count = (value: Session | null) => value?.exercises.reduce((n, e) => n + e.sets.length, 0) ?? 0;
    const before = session?.id === next?.id ? count(session) : 0;
    setSession(next);
    if (!next || count(next) === before) return;
    setCoachMessage("");
    if (count(next) < before) { resetRest(); return; }
    const last = next.exercises.flatMap((e) => e.sets.map((set) => ({ e, at: set.createdAt }))).sort((a, b) => b.at.localeCompare(a.at))[0]?.e;
    if (last && last.restSeconds > 0 && last.exercise.modality !== "cardio") persistRest(last.restSeconds, true, next);
  }

  const restProps = {
    rest: { left: restLeft, running: timerRunning }, alertsOn, onEnableAlerts: enableRestAlerts,
    onRestTimer: (seconds: number, current: Session) => { if (seconds > 0) persistRest(seconds, true, current); else resetRest(); },
  };

  /** Cierre único: resumen, reloj en cero y próxima charla limpia. */
  function finishLocally(finalSummary: SessionSummary) {
    resetRest(); clearConversation();
    setSummary(finalSummary); setSession(null); setTrainingCoachOpen(false); setPage("today");
    void bootAgent().then(setBoot).catch(() => undefined);
  }

  /** El coach ya cerró la sesión: solo se muestra el resumen. */
  async function showSummary(reply: string) {
    if (!session) return;
    const closed = await loadSession(session.id).catch(() => null);
    if (!closed) return;
    const base = summarize(closed), saved = reply.indexOf("Guardé lo de hoy");
    finishLocally(saved >= 0 ? { ...base, message: reply.slice(saved) } : base);
  }

  /** Hace un cambio en el entrenamiento mostrando que está guardando y el error, si hay. */
  async function change(work: () => Promise<void>) {
    setSaving(true); setError("");
    try { await work(); } catch (cause) { setError(errorText(cause)); } finally { setSaving(false); }
  }

  function saveSet(exercise: SessionExercise, reps: number, weightKg: number, distanceKm?: number) {
    unlockSound();
    if (!Number.isInteger(reps) || reps < 1 || reps > 1000 || !Number.isFinite(weightKg) || weightKg < 0 || weightKg > 1000) { setError("Revisá las repeticiones y el peso."); return; }
    if (exercise.exercise.modality === "cardio" && session) {
      if (distanceKm !== undefined && !(distanceKm >= 0 && distanceKm <= 1000)) { setError("Revisá los kilómetros."); return; }
      void change(async () => applySession(await recordPerformed(session, exercise, 1, reps, 0, { durationSeconds: reps * 60, distanceKm })));
      return;
    }
    void change(async () => applySession((await logSet({ sessionExerciseId: exercise.id, reps, weightKg, restSeconds: exercise.restSeconds })).session));
  }

  /** Guarda la salida medida con el mapa. Si era lo único de hoy, cierra y muestra el resumen. */
  async function saveRide(result: RideResult) {
    if (!boot) throw new Error("Sin conexión");
    const key = boot.brief.templateKey;
    let current = session;
    if (!current && !boot.doneToday && key && !boot.brief.isRestDay) setSession(current = await startSession(key));
    const resolved = await resolvePerformed(ROUTE_EXERCISE[result.kind], current, key);
    if (!resolved) throw new Error("No encontré la actividad.");
    if (!current) setSession(resolved.session);
    const next = await recordPerformed(resolved.session, resolved.exercise, 1, Math.max(1, Math.round(result.seconds / 60)), 0, { durationSeconds: result.seconds, distanceKm: result.km, route: result.route });
    setRide(null);
    if (next.exercises.every((e) => e.exercise.modality === "cardio" && e.sets.length)) { finishLocally((await closeWorkout(next)).summary); return; }
    applySession(next); setPage("training"); setCoachMessage("");
    void bootAgent().then(setBoot).catch(() => undefined);
  }

  /** Activa los avisos en este celular. Devuelve qué falta si no se pudo. */
  async function enableRestAlerts(): Promise<string | null> {
    try {
      await enablePushNotifications();
      setAlertsOn(true);
      if (session && timerRunning && restEndsAt) void scheduleRestNotification(session.id, restEndsAt);
      return null;
    } catch (cause) { return errorText(cause); }
  }

  async function toggleDeviceAlerts(on: boolean) {
    setPrefsSaving(true); setError("");
    try {
      if (on) { const problem = await enableRestAlerts(); if (problem) setError(problem); }
      else { await disablePushNotifications(); setAlertsOn(false); }
    } catch (cause) { setError(errorText(cause)); }
    finally { setPrefsSaving(false); }
  }

  async function startToday() {
    if (!boot) return;
    if (session && !isStuckSession(session)) { navigate("training"); offerRide(session); return; }
    setLoading(true); setError("");
    try {
      const latest = await bootAgent();
      setBoot(latest);
      if (latest.brief.isRestDay) { setPage("coach"); return; }
      const created = await startSession(latest.brief.templateKey ?? undefined);
      setSession(created); setPage("training"); setCoachMessage("");
      offerRide(created);
      if (latest.brief.activity === "bike_fixed") {
        setCoachVoiceMessage({ id: Date.now(), text: "Voy a hacer bicicleta fija ahora." });
        setTrainingCoachOpen(true);
      }
      setBoot((current) => current ? { ...current, session: created } : current);
    } catch (cause) { setError(errorText(cause)); }
    finally { setLoading(false); }
  }

  /** Entrena un día del plan del gimnasio, aunque hoy tocara otro. */
  async function trainDay(key: TemplateKey) {
    const next = await routineToToday(key);
    setSession(next); setCoachMessage(""); navigate("training");
    void bootAgent().then(setBoot).catch(() => undefined);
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
      // Apagar este aviso no apaga el del descanso: eso se maneja en "Avisos en este celular".
      if (enabled) { const problem = await enableRestAlerts(); if (problem) throw new Error(problem); }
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

  /** Entró con una cuenta que ya existe: si tiene la encuesta hecha, no se la repite (ni se le pisa la semana). */
  async function openAccount() {
    const { profile } = await getPrefs();
    if (!profile.name) { skipName(await accountName()); setRegistered(true); return; }
    setRegistered(true);
    const known: Survey = { ...INITIAL_SURVEY, name: profile.name, heightCm: String(profile.heightCm ?? ""), weightKg: String(profile.weightKg ?? "") };
    try { window.localStorage.setItem("gym-agent-onboarding-v1", JSON.stringify(known)); } catch { /* Sigue en esta sesión. */ }
    setSurvey(known); setLoading(true); setSurveyDone(true);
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
    if (surveyStep < SURVEY_STEPS - 1) { setSurveyStep((step) => step + 1); return; }
    const height = Number(survey.heightCm); const weight = Number(survey.weightKg.replace(",", "."));
    const completed = { ...survey, name: survey.name.trim(), heightCm: String(height), weightKg: String(weight) };
    const features = completed.features ?? INITIAL_SURVEY.features!;
    const days = Math.round(Number(completed.daysPerWeek));
    setSurvey(completed); setSurveySaving(true);
    try {
      await saveProfile({ name: completed.name, goal: completed.goal || null, daysPerWeek: days >= 1 && days <= 7 ? days : null, heightCm: height, weightKg: weight, trainingModes: completed.trainingModes ?? ["weights"] });
      // La encuesta define preferencias, no una rutina. El coach la arma después.
      const plan = Object.fromEntries(DAY_OPTIONS.map(({ key }) => [key, null])) as Partial<Record<DayKey, TemplateKey | null>>;
      await setPrefs({ visible: { ...features, history: features.history }, plan, trainingExtras: {}, trainingExtraItems: {}, trainingOverrides: {} });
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
    const heading = ["¿Cómo te llamás?", "¿Qué querés conseguir?", "¿Qué tipo de entrenamiento hacés?", "¿Cuántos días pensás venir?", "¿Cuánto medís y cuánto pesás?", "¿Qué querés usar?"][surveyStep];
    const features = survey.features ?? INITIAL_SURVEY.features!;
    return <main className="phone-app survey-app">
      <header className="app-header"><span className="wordmark">COACH</span><span className="survey-counter">{surveyStep + 1 - Number(named)} / {SURVEY_STEPS - Number(named)}</span></header>
      <div className="survey-progress"><span style={{ width: `${((surveyStep + 1 - Number(named)) / (SURVEY_STEPS - Number(named))) * 100}%` }} /></div>
      <section className="survey-content"><p className="section-kicker">PARA ACOMPAÑARTE MEJOR</p><h1>{heading}</h1>
        {surveyStep === 0 && <input className={css.nameInput} value={survey.name} maxLength={40} autoFocus autoComplete="given-name" placeholder="Tu nombre" aria-label="Tu nombre" onChange={(event) => setSurvey((current) => ({ ...current, name: event.target.value }))} onKeyDown={(event) => { if (event.key === "Enter") void submitSurvey(); }} />}
        {surveyStep === 5 && <div className={css.features}><label className={css.feature}><input type="checkbox" checked disabled /><span><strong>Registrar entrenamientos</strong><small>Siempre incluido: tu rutina, series y pesos.</small></span></label>{FEATURE_OPTIONS.map((option) => <label className={css.feature} key={option.key}><input type="checkbox" checked={features[option.key]} onChange={(event) => setSurvey((current) => ({ ...current, features: { ...features, [option.key]: event.target.checked } }))} /><span><strong>{option.title}</strong><small>{option.copy}</small></span></label>)}</div>}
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
        <div className="survey-actions">{surveyStep > Number(named) && <button className="button button-secondary" disabled={surveySaving} onClick={() => { setSurveyStep((step) => step - 1); setSurveyError(""); }}>Atrás</button>}<button className="button button-primary full-button" disabled={surveySaving} onClick={() => void submitSurvey()}>{surveySaving ? "Guardando…" : surveyStep === SURVEY_STEPS - 1 ? "Empezar" : "Seguir"} <span aria-hidden="true">→</span></button></div>
        <p className="survey-footnote">{surveyStep === 5 ? "Podés activar o desactivar funciones cuando quieras desde tu perfil." : "Podés cambiar estas opciones cuando quieras."}</p>
      </section>
    </main>;
  }

  if (!surveyChecked) return <main className="phone-app"><header className="app-header"><span className="wordmark">COACH</span></header><div className="loading-state"><span className="loading-mark" /><p>Un segundo…</p></div></main>;
  if (recovering) return <main className="phone-app survey-app"><header className="app-header"><span className="wordmark">COACH</span></header><section className="survey-content"><AccountAccess recovering /><button className="button button-primary full-button" onClick={() => { window.location.href = window.location.pathname; }}>Ir a la app</button></section></main>;
  if (!surveyDone && !started) return <Landing onStart={() => { setStarted(true); window.scrollTo(0, 0); }} />;
  if (!surveyDone && !registered) return <Register initialName={survey.name} onSignedIn={openAccount} onCreated={(name) => { skipName(name); setRegistered(true); window.scrollTo(0, 0); }} />;
  if (!surveyDone) return renderSurvey();
  if (loading && !boot) return <main className="phone-app"><header className="app-header"><span className="wordmark">COACH</span></header><div className="loading-state"><span className="loading-mark" /><p>Cargando tu día…</p></div></main>;
  if (error && !boot) return <main className="phone-app"><header className="app-header"><span className="wordmark">COACH</span></header><section className="empty-state"><span className="state-icon">!</span><p className="section-kicker">NO PUDIMOS CARGARLO</p><h1>Probemos de nuevo.</h1><p className="state-copy">{error}</p><button className="button button-primary full-button" onClick={() => { setError(""); setLoading(true); setBootAttempt((attempt) => attempt + 1); }}>Reintentar</button></section></main>;

  const prefs = boot?.prefs;
  const monthDate = new Date(calendarMonth.year, calendarMonth.month - 1, 15);
  const monthLabel = new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric" }).format(monthDate);
  const firstWeekday = (new Date(calendarMonth.year, calendarMonth.month - 1, 1).getDay() + 6) % 7;
  const blankCalendarDays = Array.from({ length: firstWeekday }, (_, index) => `blank-${index}`);

  const features = featuresOf(prefs?.visible);
  const userName = prefs?.profile.name ?? (survey.name || null);
  const openProfile = () => { setNameDraft(null); navigate("preferences"); };
  const mainHeader = (title?: string) => <TopBar title={title ? <h1 className="screen-title">{title}</h1> : undefined} name={userName} onProfile={openProfile} />;
  const homeHeader = <TopBar name={userName} onProfile={openProfile} bell={{ count: boot ? pendingCount(notices) : 0, onOpen: () => setNoticesOpen(true) }} />;
  const bottomNav = <BottomNav page={page} features={features} onNavigate={navigate} />;

  if (ride && boot) return <main className="phone-app"><RouteTracker kind={ride} owner="app" onSave={saveRide} onClose={() => setRide(null)} /></main>;

  if (summary) return <main className="phone-app"><header className="app-header"><span className="wordmark">COACH</span><span className="today-chip">HOY</span></header><section className="summary-screen"><span className="summary-check">✓</span><p className="section-kicker">ENTRENAMIENTO COMPLETADO</p><h1>Buen trabajo.<br />Ya está hecho.</h1><p className="summary-message">{summary.message}</p><div className="summary-stats"><div><strong>{summary.totalSets}</strong><span>{summary.exercises.every((item) => item.modality === "cardio") ? summary.totalSets === 1 ? "actividad" : "actividades" : "series"}</span></div><div><strong>{summary.durationMinutes}′</strong><span>minutos</span></div><div><strong>{new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(summary.totalVolumeKg || summary.bodyReps || summary.distanceKm || summary.exercises.length)}</strong><span>{summary.totalVolumeKg ? "kg movidos" : summary.bodyReps ? "repeticiones" : summary.distanceKm ? "km" : summary.exercises.length === 1 ? "ejercicio" : "ejercicios"}</span></div></div><div className="summary-list"><p className="section-kicker">LO QUE HICISTE</p>{summary.exercises.map((item) => <div className="summary-row" key={item.name}><div><strong>{item.name}</strong><small>{item.modality === "cardio" ? item.detail : `${item.sets} ${item.sets === 1 ? "serie" : "series"}${item.modality === "calisthenics" ? ` · mejor: ${item.detail}` : ""}${item.improved ? " · mejoraste" : ""}`}</small></div><span>{item.modality === "cardio" ? "" : item.modality === "calisthenics" ? `Próxima vez: ${item.next}` : `Próxima vez: ${weightLabel(item.nextStartWeightKg)}`}</span></div>)}</div><button className="button button-primary full-button" onClick={() => { setSummary(null); setPage("today"); }}>Listo</button></section></main>;

  if (page === "coach" && boot && features.coach) return <main className={`phone-app coach-screen ${css.coachPage}`}><CoachChat {...restProps} boot={boot} session={session} onSession={(next) => {
    applySession(next);
    void bootAgent().then(setBoot).catch(() => undefined);
    }} onStartTraining={() => void startToday()} onRide={() => offerRide(session)} onViewRoutine={() => navigate("routine")} onFinished={(reply) => void showSummary(reply)}
    initialMessage={coachVoiceMessage} onInitialMessageConsumed={() => setCoachVoiceMessage(undefined)} />{bottomNav}</main>;

  if (page === "routine") return <main className="phone-app routine-screen">{mainHeader("Mi rutina")}<RoutineScreen onTrain={trainDay} onLoaded={() => void bootAgent().then(setBoot).catch(() => undefined)} todaySession={session} allowedModes={prefs?.profile.trainingModes ?? ["weights"]} onCoach={features.coach ? () => navigate("coach") : undefined} />{bottomNav}</main>;
  if (page === "classes") return <ClassesScreen onBack={() => navigate("today")} />;
  if (page === "gym") return <main className="phone-app routine-screen">{mainHeader("Mis socios")}<StaffScreen />{bottomNav}</main>;
  if (page === "food" && features.food) return <main className="phone-app food-screen">{mainHeader("Comida")}<FoodScreen />{bottomNav}</main>;

  if (page === "preferences" && prefs) return <main className="phone-app preferences-screen"><TopBar title={<h1 className="screen-title">Tu perfil</h1>} name={userName} onProfile={openProfile} onBack={() => navigate("today")} /><section className="preferences-content"><label className={css.nameRow}><span>Nombre de usuario</span><input value={nameDraft ?? userName ?? ""} maxLength={40} onChange={(event) => setNameDraft(event.target.value)} onBlur={() => { if (nameDraft !== null && nameDraft.trim() !== (userName ?? "")) void saveProfile({ name: nameDraft }).then((updated) => setBoot((current) => current ? { ...current, prefs: updated } : current)).catch((cause) => setError(errorText(cause))); }} /></label><ProfileGym name={userName} /><AccountAccess /><div className="notify-settings"><div><strong>Avisos en este celular</strong><small>Para el fin del descanso y los mensajes de tu gimnasio, incluso con la pantalla bloqueada.</small></div><label className="switch"><input type="checkbox" aria-label="Avisos en este celular" checked={alertsOn} disabled={prefsSaving} onChange={(event) => void toggleDeviceAlerts(event.target.checked)} /><i /></label></div><TestAlert onEnable={enableRestAlerts} /><InstallApp /><TestAccount onEnable={enableRestAlerts} /><p className="section-kicker">A TU MANERA</p><h1>Elegí qué querés ver.</h1><p className="preferences-intro">Podés mostrar u ocultar estas partes cuando quieras.</p><div className="preference-list">{VISIBLE_OPTIONS.map((option) => <label className="preference-row" key={option.key}><span><strong>{option.label}</strong><small>{option.description}</small></span><input type="checkbox" checked={prefs.visible[option.key] !== false} disabled={prefsSaving} onChange={(event) => void savePreferences({ visible: { [option.key]: event.target.checked } })} /><i /></label>)}</div><div className="plan-settings"><p className="section-kicker">QUÉ TOCA CADA DÍA</p>{DAY_OPTIONS.map((day) => <label className="plan-row" key={day.key}><span>{day.label}</span><select value={prefs.plan[day.key] ?? "rest"} disabled={prefsSaving} onChange={(event) => void savePreferences({ plan: { [day.key]: event.target.value === "rest" ? null : event.target.value as TemplateKey } })}><option value="rest">Descanso</option>{TEMPLATE_OPTIONS.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}</select></label>)}</div><div className="notify-settings"><div><strong>Aviso del entrenamiento</strong><small>{process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ? "Te avisamos a la hora elegida, incluso con la app cerrada." : "Aviso cuando abras la app. Falta activar Push en segundo plano."}</small></div><label className="switch"><input type="checkbox" checked={prefs.notificationsEnabled} disabled={prefsSaving} onChange={(event) => void toggleWorkoutNotifications(event.target.checked)} /><i /></label></div><label className="notify-time"><span>Hora del aviso</span><input type="time" value={prefs.notifyTime} disabled={prefsSaving} onChange={(event) => void savePreferences({ notifyTime: event.target.value })} /></label><button className={`button button-secondary full-button ${css.tourAgain}`} onClick={() => { navigate("today"); setTourOpen(true); }}>Ver el recorrido de nuevo</button><button className={`button button-secondary full-button ${css.tourAgain}`} onClick={restartOnboarding}>Hacer la encuesta de nuevo</button><button className={`button button-secondary full-button ${css.tourAgain}`} onClick={() => { window.location.href = `${window.location.pathname}?nuevo=1`; }}>Empezar desde cero con una cuenta nueva</button><p className="survey-footnote">Tus entrenamientos y comidas no se borran al repetir la encuesta. Empezar desde cero crea otra cuenta anónima.</p>{prefsSaving && <p className="saving-copy">Guardando…</p>}{error && <p className="inline-error">{error}</p>}</section>{bottomNav}</main>;

  if (page === "calendar" && features.calendar) return <main className="phone-app calendar-screen">{mainHeader("Calendario")}<section className="calendar-content"><p className="section-kicker">TU PLAN Y TUS ENTRENAMIENTOS</p><div className="calendar-title-row"><button aria-label="Mes anterior" onClick={() => void moveCalendarMonth(-1)}>‹</button><h1>{monthLabel}</h1><button aria-label="Mes siguiente" onClick={() => void moveCalendarMonth(1)}>›</button></div><div className="calendar-modes"><button className={calendarMode === "list" ? "active" : ""} onClick={() => setCalendarMode("list")}>Lista</button><button className={calendarMode === "month" ? "active" : ""} onClick={() => setCalendarMode("month")}>Mes</button></div>{calendarLoading ? <p className="loading-copy">Cargando calendario…</p> : calendarMode === "list" ? <div className="calendar-list">{calendarDays.map((day) => <CalendarListItem day={day} key={day.date} onOpen={() => setOpenDay(day)} />)}</div> : <div className="month-grid"><div className="weekday-grid">{["L", "M", "M", "J", "V", "S", "D"].map((label, index) => <span key={`${label}-${index}`}>{label}</span>)}</div><div className="date-grid">{blankCalendarDays.map((blank) => <span className="date-blank" key={blank} />)}{calendarDays.map((day) => <button key={day.date} className={`date-cell ${day.isToday ? "today" : ""} ${day.done ? "done" : ""} ${day.planned ? "planned" : ""}`} onClick={() => setOpenDay(day)} aria-label={`${day.date}: ${day.done?.title ?? day.plannedTitle ?? "Descanso"}`}><span>{datePart(day.date)}</span>{(day.done || day.planned) && <i />}</button>)}</div><p className="calendar-legend"><span className="legend-plan" /> Planificado <span className="legend-done" /> Entrenado</p></div>}{error && <p className="inline-error">{error}</p>}</section>{openDay && <DaySheet day={openDay} onClose={() => setOpenDay(null)} />}{bottomNav}</main>;

  if (page === "history" && features.history) return <main className="phone-app history-screen">{mainHeader("Historial")}<HistoryScreen showFood={features.food} />{bottomNav}</main>;

  if (page === "training" && session) return <>
    <TrainingScreen session={session} rest={{ left: restLeft, running: timerRunning, started: restStarted }} showTimer={visible?.timer !== false} showCoach={features.coach}
      busy={saving || loading} error={error} tip={coachMessage} alertsOn={alertsOn}
      onBack={() => navigate("today")} onReload={() => void startToday()} onCoach={() => setTrainingCoachOpen(true)} onLog={saveSet} onFinish={() => void change(async () => { const r = await closeWorkout(session); finishLocally(r.routine ? { ...r.summary, message: savedRoutineText(r.routine) } : r.summary); })}
      onFeel={(feel) => void change(async () => { const r = await rateLastSet(session, feel); applySession(r.session); setCoachMessage(r.message); })}
      onWarmup={(e, data) => void change(async () => applySession(data ? await recordPerformed(session, e, 1, data.reps, data.weightKg, { warmup: true }) : await setWarmupDone(session, e.id, false)))}
      onSwap={() => void change(async () => { const active = currentSessionExercise(session); if (!active) return; const r = await swapExercise(active.id); applySession(r.session); setCoachMessage(r.message); })}
      onPick={(e) => void change(async () => applySession((await activateExercise(session, e.exercise, boot?.brief.templateKey)).session))}
      onRide={setRide} onRest={(seconds, running) => persistRest(seconds, running)} onSkipRest={resetRest} onEnableAlerts={enableRestAlerts} />
    {trainingCoachOpen && boot && <section className="training-coach-panel" aria-label="Coach"><CoachChat onClose={() => setTrainingCoachOpen(false)} onRide={() => offerRide(session)} boot={boot} session={session}
      onSession={(next) => { applySession(next); void bootAgent().then(setBoot).catch(() => undefined); }} {...restProps} onFinished={(reply) => void showSummary(reply)}
      initialMessage={coachVoiceMessage} onInitialMessageConsumed={() => setCoachVoiceMessage(undefined)} /></section>}
  </>;

  return <main className="phone-app today-screen">
    {homeHeader}
    {boot && <HomeScreen boot={boot} session={session} name={userName} features={features} busy={loading} onLoadRoutine={() => {
      if (boot.brief.activity) { void startToday(); return; }
      navigate("coach");
    }} onTrain={() => { navigate("training"); offerRide(session); }} onNavigate={navigate} />}
    {noticesOpen && !tourOpen && <DayProposals notices={notices} onChange={() => setNotices((n) => ({ ...n, change: null }))} onClose={() => { markProposalsSeen(); setNoticesOpen(false); refreshBell((n) => n + 1); }} />}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {bottomNav}
    {tourOpen && boot && !loading && <Tour features={features} onDone={() => { setTourOpen(false); if (features.coach) navigate("coach"); }} />}
  </main>;
}

function CalendarListItem({ day, onOpen }: { day: CalendarDay; onOpen: () => void }) {
  return <button type="button" onClick={onOpen} className={`calendar-day-card ${day.isToday ? "today" : ""}`}><div className="calendar-date"><strong>{datePart(day.date)}</strong><span>{new Intl.DateTimeFormat("es-AR", { weekday: "short", month: "short", timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(`${day.date}T12:00:00`))}</span></div><div className="calendar-day-info">{day.done ? <><span className="day-done-label">HECHO</span><strong>{day.done.title}</strong><small>{dayStats(day.done).join(" · ")}</small></> : day.plannedTitle ? <><span className="day-plan-label">PLAN</span><strong>{day.plannedTitle}</strong><small>{day.isToday ? "Para hoy" : day.date < argDate() ? "No lo registraste" : "Planificado"}</small></> : <><strong className="rest-label">Descanso</strong><small>Sin entrenamiento planificado</small></>}</div>{day.isToday ? <span className="today-badge">HOY</span> : (day.done || day.plannedTitle) && <span className="calendar-open" aria-hidden="true">›</span>}</button>;
}

/** Dos tonos cortos al terminar el descanso. */
function beep(audio: AudioContext | null) {
  if (!audio || audio.state !== "running") return;
  [0, 0.28].forEach((delay) => {
    const tone = audio.createOscillator(), volume = audio.createGain(), at = audio.currentTime + delay;
    tone.frequency.value = 880; volume.gain.setValueAtTime(0.25, at); volume.gain.exponentialRampToValueAtTime(0.001, at + 0.22);
    tone.connect(volume).connect(audio.destination); tone.start(at); tone.stop(at + 0.24);
  });
}
