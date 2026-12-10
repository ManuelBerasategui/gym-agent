# API backend para la UI (dueño: Claude)

Todo en `src/lib/gym.ts`; tipos en `src/types/gym.ts`. Ya conectado al Supabase real (auth anónima automática).
Usar solo desde componentes cliente (`"use client"`).

```ts
import { getTodaySession, logSet, swapExercise, finishSession } from "@/lib/gym";
import type { Session, SessionExercise, CoachResponse, SessionSummary } from "@/types/gym";
```

| Función | Hace | Devuelve |
|---|---|---|
| `getTodaySession()` | Carga la rutina de hoy (la crea la 1ª vez) | `Session` |
| `logSet({ sessionExerciseId, reps, weightKg, restSeconds?, feel? })` | Guarda la serie | `{ set, decision, session }` |
| `swapExercise(sessionExerciseId)` | "Máquina ocupada": cambia por equivalente | `{ session, message }` |
| `finishSession(session.id)` | Cierra y resume | `SessionSummary` |

## Mapeo con la UI actual
| UI (`startingRoutine`) | `SessionExercise` |
|---|---|
| `name` | `exercise.name` |
| `focus` | `exercise.muscleGroup` |
| `sets` / `reps` | `targetSets` / `targetReps` |
| `weight` | `targetWeightKg` (kg, número) |
| `previous` | `previous` → `{ weightKg, reps } \| null` ("La última: 40 kg × 8") |
| `rest` | `restSeconds` |
| `completed` | `sets.length` |

## Flujo de una serie
1. Al montar: `const session = await getTodaySession()` → reemplaza `startingRoutine`.
2. Al tocar "Registrar serie": `const { decision, session } = await logSet({...})` → `setSession(session)`.
3. `decision.message` = frase del coach, mostrarla tal cual. `decision.next` = peso/reps/descanso de la próxima serie
   (`session` ya trae `targetWeightKg` y `restSeconds` actualizados: usar `restSeconds` para el timer).
4. `feel` (`"easy" | "ok" | "hard"`) es opcional: si la UI agrega los 3 botones Fácil/Justo/Duro, pasarlo a `logSet` y el coach ajusta.
5. "Máquina ocupada": `const { session, message } = await swapExercise(id)`.
6. Al terminar todo: `finishSession(session.id)`.

## Contrato del coach
`askCoach(req: CoachRequest): Promise<CoachResponse>` en `src/lib/coach.ts`. Hoy responde con reglas locales
(`source: "rules"`); cuando haya LLM cambia solo esa función, la UI no se toca.
`logSet` ya llama al coach internamente; la UI normalmente no necesita llamarlo directo.
