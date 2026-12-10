# BRIEF — Gym Agent (customer journey + plan de implementación)

## 1. Qué es (una línea)
El coach que va con vos en el gimnasio: te dice qué hacer ahora, ajusta cada serie según cómo te sentiste y te resuelve los imprevistos ("máquina ocupada") sin que pienses.

## 2. Punto de partida: GhostFit y qué recortamos
GhostFit = 4 pestañas (Hoy / Calendario / Coach / Perfil), toggle Workout|Food, chat con IA, voz, calculadora de discos, macros, medidas corporales, suscripción.

| Lo mantenemos | Lo cortamos |
|---|---|
| Rutina del día | Comida / macros / agua |
| Registro de series | Calendario, perfil, medidas, analytics |
| Coach IA | Chat libre (el coach actúa, no conversa) |
| Timer de descanso | Suscripción, ajustes, notificaciones |

**Simplificación:** UNA sola pantalla durante el entrenamiento. Se usa con una mano, sudado, en 3 segundos.

## 3. Diferenciador clave: coach que se adapta EN VIVO
GhostFit registra lo que hiciste. Nosotros **decidimos lo que sigue**, serie por serie:
1. **Feedback de 1 toque** tras cada serie (Fácil / Justo / Duro) → el agente ajusta peso y descanso de la próxima serie.
2. **"Máquina ocupada"** → el agente cambia al instante por un ejercicio equivalente (mismo músculo) y reordena la sesión.
3. Al cerrar: resumen con lo que mejoró y el peso de partida de la próxima vez.

Frase para el pitch: *"No es un registro de entrenamientos, es un coach que decide por vos mientras entrenás."*

## 4. Customer journey (un entrenamiento)
| # | Momento | Qué hace el usuario | Dolor | Qué hace la app/agente | Supabase |
|---|---|---|---|---|---|
| 1 | Llega y abre | Abre la app, ya ve la sesión de hoy | Buscar la rutina en la app del gym | Carga la sesión del día, botón único "Empezar" | Auth anónima + DB |
| 2 | Ejercicio actual | Mira qué toca | Acordarse el peso de la última vez | Muestra ejercicio, series×reps y **peso sugerido** | DB (historial) |
| 3 | Hace la serie | Toca "Listo" (reps/peso precargados, editables) | Anotar en el celu con las manos ocupadas | Guarda la serie | DB |
| 4 | Siente la serie | Toca Fácil / Justo / Duro | No saber si subir o bajar | **Agente ajusta** peso y descanso de la próxima serie, lo dice en una frase | Edge Function `coach` |
| 5 | Descansa | Espera | Mirar el reloj | Timer con el descanso ajustado, aviso al terminar | — |
| 6 | Imprevisto | Toca "Ocupada" | Perder 10 min esperando | **Swap** por equivalente, reordena la sesión | Edge Function `coach` + DB |
| 7 | Termina | Última serie | No saber si progresó | Resumen + peso inicial de la próxima sesión | DB |

## 5. Alcance MVP (lo que SÍ entra, en orden)
1. Sesión del día cargada desde DB (seed) y pantalla única de entrenamiento.
2. Registrar serie + feedback de 1 toque.
3. Ajuste del agente (regla de sobrecarga progresiva; si hay API key de LLM, la frase la genera el LLM; si no, plantilla).
4. "Máquina ocupada" → swap.
5. Resumen final.
6. (Si sobra tiempo) Realtime: la sesión se refleja en vivo en una segunda pantalla.

**Fuera de alcance:** comida, calendario, perfil, voz, chat libre, pagos.

## 6. Contrato entre agentes (para no pisarnos)
Tipos en `src/types/gym.ts` (dueño: Claude). Funciones en `src/lib/gym.ts` (dueño: Claude). La UI solo las consume.

```ts
getTodaySession(): Promise<Session>                       // crea o recupera la sesión de hoy
logSet(input: { sessionExerciseId: string; reps: number; weight: number; feel: 'easy'|'ok'|'hard' }): Promise<CoachDecision>
swapExercise(sessionExerciseId: string): Promise<{ replacement: SessionExercise; message: string }>
finishSession(sessionId: string): Promise<SessionSummary>
// CoachDecision = { nextWeight: number; nextReps: number; restSeconds: number; message: string }
```
Mientras no esté listo, la UI usa mocks con ESTA misma forma, y después solo cambia el import.

## 7. Reparto
| Quién | Hace |
|---|---|
| **Claude** (`claude/*`) | Migraciones + seed, RLS, Auth anónima, Edge Function `coach`, `src/types/gym.ts`, `src/lib/gym.ts` |
| **ChatGPT/Codex** (`codex/*`) | UI en `src/app` y `src/components`: pantalla única, feedback 1 toque, timer, botón "Ocupada", resumen, estilos mobile-first, `<title>`/descripción/ícono |
| **Humano** | Merge a `main`, envío en la plataforma del evento |

## 8. Criterio de "listo" para enviar el proyecto
- Una sesión completa funciona de punta a punta en el celular en la URL pública.
- Los datos se guardan en Supabase (se ve en el dashboard: eso es lo que piden los hosts).
- La página se explica sola en 3 segundos (título + una línea + botón Empezar).
- Commits frecuentes en el historial.
