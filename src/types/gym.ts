// Tipos compartidos Gym Agent. Dueño: Claude. La UI (src/app, src/components) solo los consume.
// Unidades: pesos en kg, descansos en segundos.

export type Feel = "easy" | "ok" | "hard";
export type TrainingMode = "weights" | "calisthenics" | "cardio";

export type Exercise = {
  id: string;
  name: string;
  muscleGroup: string; // "Pecho", "Espalda", "Hombros", "Brazos"
  swapGroup: string; // ejercicios equivalentes comparten swapGroup
  defaultSets: number;
  defaultReps: number;
  defaultWeightKg: number;
  restSeconds: number;
  aliases?: string[];
  modality?: "weights" | "calisthenics" | "cardio";
  equipment?: string;
};

/** Una serie registrada. */
export type SetLog = {
  id: string;
  sessionExerciseId: string;
  setNumber: number; // 1..n
  reps: number;
  weightKg: number;
  restSeconds: number | null;
  feel: Feel | null;
  createdAt: string; // ISO
  isWarmup: boolean;
  isEstimated?: boolean;
  durationSeconds?: number | null;
  distanceKm?: number | null;
};

/** Un ejercicio dentro de la sesión de hoy (el "objetivo" + lo ya hecho). */
export type SessionExercise = {
  id: string;
  sessionId: string;
  position: number;
  exercise: Exercise;
  targetSets: number; // 0 = todavía no se indicó el objetivo de series
  stoppedEarly?: boolean;
  warmupDone?: boolean;
  warmupChecked?: boolean;
  targetReps: number;
  targetWeightKg: number; // peso sugerido para la próxima serie
  restSeconds: number;
  sets: SetLog[]; // series hechas hoy, ordenadas por setNumber
  /** Última vez que se hizo (otra sesión). null si es la primera vez. */
  previous: { weightKg: number; reps: number } | null;
};

export type SessionStatus = "active" | "finished";

/** La "rutina de hoy" ya iniciada. Es lo que carga getTodaySession(). */
export type Session = {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  status: SessionStatus;
  startedAt: string;
  finishedAt: string | null;
  exercises: SessionExercise[]; // ordenados por position
};

export type LogSetInput = {
  sessionExerciseId: string;
  reps: number;
  weightKg: number;
  restSeconds?: number;
  feel?: Feel;
  isWarmup?: boolean;
};

export type SessionSummary = {
  sessionId: string;
  durationMinutes: number;
  totalSets: number;
  totalVolumeKg: number;
  exercises: {
    name: string;
    sets: number;
    bestWeightKg: number;
    bestReps: number;
    previousWeightKg: number | null;
    improved: boolean;
    nextStartWeightKg: number;
    nextTargetReps: number;
    modality?: Exercise["modality"];
    /** Lo mejor que hizo, ya escrito: "45 segundos", "30 min, 5 km". */
    detail?: string;
    /** Con qué arranca la próxima. En cardio no se propone nada. */
    next?: string;
  }[];
  message: string;
  cardioSeconds?: number;
  distanceKm?: number;
  bodyReps?: number;
};

// ---------- Contrato del coach ----------

/** Contexto compacto del entrenamiento que se le manda al coach. */
export type CoachContext = {
  sessionId: string;
  title: string;
  elapsedMinutes: number;
  completedSets: number;
  totalSets: number;
  current: {
    sessionExerciseId: string;
    name: string;
    muscleGroup: string;
    setsDone: number;
    targetSets: number;
    targetReps: number;
    targetWeightKg: number;
    restSeconds: number;
    modality?: TrainingMode;
  };
  lastSet?: { reps: number; weightKg: number; feel: Feel | null };
  previous: { weightKg: number; reps: number } | null;
  remainingExercises: string[]; // nombres que faltan, en orden
};

export type CoachRequest =
  | { kind: "after_set"; context: CoachContext } // tras registrar una serie
  | { kind: "busy_machine"; context: CoachContext } // "máquina ocupada"
  | { kind: "question"; context: CoachContext; text: string }; // texto libre (opcional)

export type CoachResponse = {
  message: string; // una frase corta para mostrar tal cual
  /** Ajuste para la próxima serie. Ausente si el coach solo responde texto. */
  next?: { weightKg: number; reps: number; restSeconds: number };
  /** Solo en busy_machine: ejercicio equivalente sugerido. */
  swapTo?: { exerciseId: string; name: string };
  source: "rules" | "llm";
};

// ---------- Agente proactivo, plan, voz y preferencias ----------

export type DayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export type TemplateKey = "push" | "pull" | "legs" | "full";
export type ActivityKind = "bike_outdoor" | "bike_fixed" | "cardio" | "calisthenics";
export type TrainingDay = { kind: "gym"; key: TemplateKey } | { kind: "activity"; activity: ActivityKind };
export type ActivityHabit = { activity: ActivityKind; time: string };
export type ScheduledRoutineItem = { exerciseId: string; name: string; sets: number; reps: number; weightKg: number; modality?: string; equipment?: string };

/** Un ejercicio de una rutina guardada. weightKg null = todavía no sabemos con cuánto. */
export type RoutineItem = { exerciseId: string; name: string; sets: number; reps: number; weightKg: number | null; modality?: TrainingMode; equipment?: string; /** Viene del plan que cargó el gimnasio. */ gym?: { plan: string; goal: string; label: string; block: string } };
export type Routine = { key: TemplateKey; title: string; items: RoutineItem[]; custom: boolean; days: DayKey[] };

/** Encuesta inicial. */
export type UserProfile = {
  name: string | null;
  goal: "strength" | "hypertrophy" | "endurance" | null;
  daysPerWeek: number | null;
  heightCm: number | null;
  weightKg: number | null;
  trainingModes?: TrainingMode[];
};

export type UserPrefs = {
  profile: UserProfile;
  routineVariety: "repeat" | "rotate";
  /** Qué secciones quiere ver. La UI muestra/oculta según esto. */
  visible: { calendar: boolean; timer: boolean; coachTips: boolean; history: boolean; voice: boolean; [k: string]: boolean };
  plan: Record<DayKey, TemplateKey | null>; // qué toca cada día (null = descanso)
  activityHabits: Partial<Record<DayKey, ActivityHabit>>;
  trainingOverrides: Record<string, TrainingDay | null>;
  trainingExtras: Partial<Record<DayKey, ("cardio" | "calisthenics")[]>>;
  /** Por día de la semana o, para un día puntual, por fecha (YYYY-MM-DD). */
  trainingExtraItems: Partial<Record<string, ScheduledRoutineItem[]>>;
  notificationsEnabled: boolean;
  notifyTime: string; // "18:00"
};

export type ExerciseSuggestion = {
  exerciseName: string;
  lastWeightKg: number | null;
  suggestedWeightKg: number;
  text: string; // frase directa, voseo
};

/** Lo que el agente propone hoy sin que el usuario pregunte. */
export type DailyBrief = {
  date: string;
  templateKey: TemplateKey | null;
  activity?: ActivityKind;
  isRestDay: boolean;
  title: string; // "Pecho, hombro y tríceps"
  notificationTitle: string; // para la notificación
  notificationBody: string;
  headline: string; // sugerencia principal ("¿Y si hoy subís 2,5 kg en Press banca?")
  suggestions: ExerciseSuggestion[];
};

export type VoiceEntry = {
  transcript: string;
  exerciseName: string | null; // ejercicio reconocido
  sessionExerciseId: string | null;
  sets: number;
  repsPerSet?: number[];
  reps: number | null;
  weightKg: number | null;
  /** Lo que falta para poder guardar (la UI puede preguntar). */
  missing: ("exercise" | "reps" | "weight")[];
  /** Datos que el usuario no dijo y se completaron con lo planeado (la UI puede avisar "asumí 10 × 16 kg"). */
  assumed: ("reps" | "weight")[];
  isWarmup?: boolean;
  distanceKm?: number;
};

// ---------- Historial, calendario y arranque del agente ----------

export type HistoryDay = {
  date: string; // YYYY-MM-DD
  title: string;
  sets: number;
  volumeKg: number;
  finished: boolean;
  cardioSeconds?: number;
  distanceKm?: number;
  /** Repeticiones sin peso externo. */
  bodyReps?: number;
  cardioSets?: number;
  muscles?: string[];
};

/** Un día de la tira semanal de la pantalla principal (lunes a domingo). */
export type WeekDay = {
  date: string;
  label: string; // "Lu"
  day: number; // 11
  isToday: boolean;
  plannedTitle: string | null;
  done: boolean;
};

/** Resumen para la pantalla de historial. */
export type HistoryOverview = {
  weekStart: string; // lunes de esta semana
  headline: string; // "Esta semana venís 3 de 4"
  weekDone: number;
  weekPlanned: number;
  streakDays: number;
  weeks: { label: string; sessions: number; volumeKg: number }[]; // últimas 8 semanas, de la más vieja a la actual
  muscles: { name: string; sessions: number }[]; // últimos 30 días
  days: HistoryDay[];
};

export type CalendarDay = {
  date: string;
  planned: TemplateKey | null; // qué tocaba según el plan
  plannedTitle: string | null;
  done: HistoryDay | null; // lo que hizo (null si no entrenó)
  isToday: boolean;
};

export type VoiceIntent =
  | { type: "log"; entry: VoiceEntry }
  | { type: "busy_machine" }
  | { type: "finish" }
  | { type: "unknown" };

/** Todo lo que necesita la pantalla principal, en una sola llamada. */
export type AgentBoot = {
  prefs: UserPrefs;
  brief: DailyBrief;
  session: Session | null; // null => "No hay rutinas cargadas" + botón cargar
  streakDays: number;
  weekDone: number;
  weekPlanned: number;
  doneToday: boolean;
  week: WeekDay[];
  recent: HistoryDay[]; // últimos 3 entrenamientos (sin hoy)
};

// ---------- Chat con el agente ----------
export type ChatMessage = { role: "user" | "agent"; text: string };
export type CardioPoint = { latitude: number; longitude: number; timestamp: number; /** Empieza un tramo nuevo después de una pausa. */ cut?: boolean };
export type BikeDraft = {
  mode: "done" | "start";
  variant?: "outdoor" | "fixed";
  durationSeconds?: number;
  distanceKm?: number;
  startedAt?: number;
  route?: CardioPoint[];
};

export type DayDraft = { date: string; activity: "calisthenics" | "cardio"; items: ScheduledRoutineItem[] };

export type ChatState = {
  bikeDraft?: BikeDraft;
  bookingDate?: string;
  /** Otro día que se está armando, o la actividad elegida para hoy. */
  dayDraft?: DayDraft;
  /** Frase que espera saber de qué agarre habla. */
  gripText?: string;
  bookingTime?: number;
  bookingType?: "musculacion" | "funcional" | "boxing";
  routineSetup?: { gym?: boolean; mode?: "plan" | "existing"; split?: "full" | "split"; groups?: TemplateKey[]; extras?: ("cardio" | "calisthenics")[]; cardioType?: "run" | "bike"; weeklyDays?: number; extraDraft?: { exerciseIds: string[]; daysPerWeek?: number } };
  bikeRepeat?: { day: DayKey; time: string; activity: "bike_outdoor" | "bike_fixed" };
  /** Registro a medio completar: el agente está esperando un dato. */
  pending: VoiceEntry | null;
  asking: "booking_time" | "set_details" | "setup_start" | "building_today" | "building_first" | "gym_today" | "bike_repeat" | "setup_gym" | "setup_split" | "setup_extras" | "setup_extra_details" | "setup_cardio_frequency" | "setup_cardio_choice" | "setup_schedule" | "setup_exercise_choice" | "setup_routine_details" | "setup_existing_details" | "setup_variety" | "routine_ready" | "finish_confirm" | "bike_variant" | "cardio_duration" | "cardio_distance" | "cardio_tracking" | "exercise" | "weight" | "reps" | "warmup_confirm" | "grip_confirm" | "plan_day" | "reset_routine" | "routine_group" | "routine_exercises" | "routine_limitations" | "routine_limitation_details" | null;
  resetRoutineKey?: TemplateKey;
  /** Rutina dictada que espera saber de qué grupo es. */
  routineDraft?: { items: ParsedRoutineItem[]; days: DayKey[]; today: boolean; key?: TemplateKey; limitationDetails?: boolean } | null;
};
/** Ejercicio entendido de una rutina dictada, todavía sin guardar. */
export type ParsedRoutineItem = { name: string; sets: number; reps: number; weightKg: number | null; known: boolean; /** Solo para crear un ejercicio que no está en el catálogo. */ muscle?: string };
export const EMPTY_CHAT: ChatState = { pending: null, asking: null };

/** Propuesta del coach para mejorar la rutina. Nunca se aplica sola: el usuario acepta o descarta. */
export type ProposalKind = "swap" | "rotate" | "add_set" | "add_reps" | "add_exercise";
export type CoachProposal = {
  id: string; kind: ProposalKind; routineKey: TemplateKey;
  exerciseId: string; exerciseName: string;
  toExerciseId?: string; toExerciseName?: string;
  message: string;
};
