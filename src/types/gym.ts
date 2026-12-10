// Tipos compartidos Gym Agent. Dueño: Claude. La UI (src/app, src/components) solo los consume.
// Unidades: pesos en kg, descansos en segundos.

export type Feel = "easy" | "ok" | "hard";

export type Exercise = {
  id: string;
  name: string;
  muscleGroup: string; // "Pecho", "Espalda", "Hombros", "Brazos"
  swapGroup: string; // ejercicios equivalentes comparten swapGroup
  defaultSets: number;
  defaultReps: number;
  defaultWeightKg: number;
  restSeconds: number;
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
};

/** Un ejercicio dentro de la sesión de hoy (el "objetivo" + lo ya hecho). */
export type SessionExercise = {
  id: string;
  sessionId: string;
  position: number;
  exercise: Exercise;
  targetSets: number;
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
/** Alias: la rutina de hoy es la sesión activa. */
export type Routine = Session;

export type LogSetInput = {
  sessionExerciseId: string;
  reps: number;
  weightKg: number;
  restSeconds?: number;
  feel?: Feel;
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
    previousWeightKg: number | null;
    improved: boolean;
    nextStartWeightKg: number;
  }[];
  message: string;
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
