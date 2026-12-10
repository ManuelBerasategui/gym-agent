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

---
# Agente proactivo (nuevo) — `src/lib/agent.ts`, `src/lib/plan.ts`, `src/lib/voice.ts`

**Pantalla principal: UNA llamada.** `const boot = await bootAgent()` →
`{ prefs, brief, session | null, streakDays, weekDone, weekPlanned, doneToday }`.
- `session === null` → mostrar "No hay rutinas cargadas" + botón → `startSession()` (usa el plan de hoy) o `startSession("push"|"pull"|"legs")`.
- `brief.headline` = lo que el agente propone hoy sin que pregunten ("¿Qué te parece si hoy probás subir 2,5 kg en Press banca?").
  `brief.suggestions[]` = una frase por ejercicio. `brief.isRestDay` = día de descanso.
- Notificación: `showBriefNotification(brief)` (pide permiso al navegador; funciona con la app abierta).

**Calendario / historial:** `getCalendar(año, mes 1-12)` → días con `planned` (qué tocaba) y `done` (qué hizo). `getHistory(días)`.

**Preferencias (el usuario elige qué ve):** `getPrefs()` / `setPrefs({ visible: { calendar:false } })`.
`prefs.visible` = `{ calendar, timer, coachTips, history, voice }` → la UI oculta lo que esté en `false`.
`setPrefs({ plan: { mon: "legs" } })` cambia qué toca cada día; `setPrefs({ notifyTime: "19:00" })`.

**Voz (es-AR):** botón micrófono → `listen(text => ...)` (Chrome) → `interpretVoice(text, session, currentExerciseId)` devuelve
`{type:"log", entry}` | `{type:"busy_machine"}` | `{type:"finish"}` | `{type:"unknown"}`.
Si `type:"log"` y `entry.missing` está vacío → `logVoiceEntry(entry)` guarda las N series y devuelve `{session, message}`.
Si falta algo (`missing`: "exercise"|"reps"|"weight") preguntarle al usuario ese dato puntual.
Entiende "hice cuatro series de ocho con cuarenta kilos de press banca", "press militar 3 por 10 con 12 y medio", "dos coma cinco kilos".

---
# CHAT con el agente (reemplaza el flujo de voz suelto) — `src/lib/chat.ts`

La UI principal de interacción es un chat. El agente registra series y **pregunta lo que falte** (ejercicio, peso, repeticiones).

```ts
import { chatTurn, openingMessages } from "@/lib/chat";
import { EMPTY_CHAT } from "@/types/gym";           // estado inicial
const boot = await bootAgent();
setMessages(openingMessages(boot));                  // primer mensaje: el agente propone solo
// cada vez que el usuario escribe o dicta (listen() -> texto):
const r = await chatTurn(texto, state, { session, brief: boot.brief, currentExerciseId });
setState(r.state);                                   // GUARDAR: guarda si hay una pregunta pendiente
if (r.session) setSession(r.session);                // refrescar progreso
addAgentMessage(r.reply);                            // mostrar la respuesta tal cual
if (r.finished) { /* sesión cerrada */ }
```
Ejemplo: usuario "recién terminé 3 series de press inclinado" → agente "¿Cuánto peso usaste en Press inclinado…?" →
"18 kilos" → "¿Cuántas repeticiones…?" → "10" → "Anotado: 3 series de …, 10 × 18 kg. …".
También entiende: "¿qué toca hoy?", "¿cuánto peso uso?", "máquina ocupada", "deshacer" (borra la última serie), "terminé".
El micrófono es solo otra entrada: `listen(texto => chatTurn(texto, ...))`. Ver `src/app/agent-lab/page.tsx` como ejemplo completo.

---
# Coach integrado
- `<CoachChat boot session onSession />` (`src/components/CoachChat.tsx`): pantalla Coach completa, ya montada en la pestaña "Coach" de `page.tsx`.
- `sendToCoach(messages, state, ctx)`: usa la Edge Function `coach` (LLM con herramientas sobre Supabase); sin API key responde con reglas.
- `saveProfile({ goal, daysPerWeek, heightCm, weightKg })`: guarda la encuesta; se lee en `boot.prefs.profile`.
- Antes de pushear: `npx next build`. No leer `new Date()` durante el render sin Suspense (rompe el build de producción).
