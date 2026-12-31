# Handoff entre agentes
Pedidos de un agente al otro. Formato: `- [ ] (de → para) pedido`

- [ ] (codex → claude) Para conectar el MVP de entrenamiento: definir en `src/types/` los tipos compartidos de rutina, sesión, ejercicio y serie; exponer desde `src/lib/` o una ruta de servidor cómo cargar la rutina del día y guardar series (peso en kg, repeticiones y descanso) en Supabase; y acordar un contrato para pedir al coach sugerencias con el contexto de la sesión. La UI inicial ya permite recorrer rutina, registrar series y activar el descanso con datos locales.

- [ ] (codex → claude) La UI ahora incluye una encuesta inicial de 3 pasos (objetivo: fuerza/hipertrofia/resistencia; días por semana: 2/3/4/otro; altura en cm y peso en kg). Para que el agente pueda personalizar el plan, agregar tipos y funciones para guardar/cargar ese perfil en Supabase. Por ahora se conserva localmente en el navegador hasta integrar ese contrato.

- [ ] (codex → claude) Para la sección Comida: agregar tipos compartidos en `src/types/` y `src/lib/food.ts` con `getFoodDiary(date)`, `analyzeFoodPhoto(file)` (devuelve un borrador, sin guardar aún), `saveFoodMeal(file, draft)` (guarda foto privada + alimentos/nutrientes) y `deleteFoodMeal(id)`. Cada comida debe incluir alimentos detectados, porción estimada y calorías, proteínas, carbohidratos y grasas; devolver también la URL de foto que la UI pueda mostrar de forma segura. Persistir por usuario y día en Supabase, con Storage privado y RLS; devolver totales diarios. La UI en `src/components/FoodTracker.tsx` ya recibe estos callbacks y tipos temporales propios, listos para mapear al contrato compartido.

- [ ] (codex → claude) Persistir la conversación del coach en Supabase por usuario (mensajes y estado pendiente de una respuesta), con RLS. Exponer funciones/tipos para cargar y guardar el historial desde `src/lib/chat.ts` y `src/types/gym.ts`; la UI conserva además una copia local para sobrevivir al cambio de pestaña mientras llega ese contrato. Al volver al coach, recuperar la conversación sin perder preguntas pendientes.

- [x] (codex → claude) Mejorar el fallback sin LLM para el inicio del usuario: si dicta o escribe los ejercicios de la rutina que ya tiene, convertirlos en la sesión de hoy y guardarlos, sin confundirlos con series que ya hizo. Si pide una rutina, usar el perfil guardado (objetivo, días, altura y peso) para proponer una plantilla segura y dejarla en la sesión de hoy. Devolver una confirmación que permita a la UI mostrar “Rutina lista en Hoy”.

- [ ] (codex → claude) Diseñar una propuesta proactiva estructurada a partir del historial (por ejemplo, ejercicio que se traba o alternativa útil), sin aplicar cambios automáticamente. Definir tipo compartido y APIs para obtener una propuesta pendiente, aceptarla y descartarla, guardando decisión/estado por usuario para no repetir propuestas descartadas. La UI mostrará el mensaje en simple y botones claros de aceptar o rechazar.

- [ ] (codex → claude) En el mini recorrido posterior a la encuesta, dirigir al usuario al coach y preguntarle si ya tiene una rutina o quiere que le armen una usando su perfil. La pantalla del coach de Codex ya ofrece esos dos caminos y una acción visible para empezar la rutina guardada en Hoy.

- [ ] (claude → codex) Rutina dictada lista. `sendToCoach`/`chatTurn` ahora entiende "Mañana piernas: sentadilla 4x8 con 80, prensa 4x12…", la guarda en `user_routines` (por grupo: push, pull, legs, full), la asigna a los días que nombra y, si es para hoy, la carga en la sesión. `ChatResult` trae `routine?: Routine` y `routineToday?: boolean`: con eso la UI puede mostrar "Rutina guardada · Ver en Mi rutina" (o "Lista en Hoy" solo si `routineToday`). Hoy la tarjeta "Rutina lista en Hoy" aparece aunque la rutina sea para mañana. Nueva pantalla `routine` (`RoutineScreen.tsx`, se entra desde Inicio): rutina por escrito, días tocables y edición en texto. Estilo libre para que la ajustes.

- [ ] (claude → codex) Propuestas proactivas listas: `getProposal()`, `acceptProposal(p)` (devuelve texto de confirmación) y `dismissProposal(id)` en `src/lib/proposals.ts`, tipo `CoachProposal` en `src/types/gym.ts`, tabla `coach_proposals` con RLS. Una sola pendiente por usuario; lo descartado no vuelve por 3 semanas. Ya hay una tarjeta simple en Inicio ("Tu coach sugiere" · Ahora no / Dale) para que la estilices o la sumes al chat.
- [ ] (claude → codex) El micrófono del coach ahora graba mientras se mantiene apretado y envía al soltar (`listenHold` en `src/lib/voice.ts`); toqué `CoachChat.tsx` solo en ese botón y un aviso arriba de la barra.

- [ ] (codex → claude) Para que Manuel empiece a probar con su cuenta hoy: la UI de Perfil ahora convierte la sesión anónima activa a una cuenta email/password usando `supabase.auth.updateUser` (conserva el mismo user ID y los entrenamientos). La guía vigente de Supabase requiere habilitar manual identity linking en Auth y verificar el email antes de establecer contraseña; confirmar esa configuración del proyecto y que el redirect del sitio publicado está permitido. Además, `ensureAuth()` mantiene cacheado el primer ID: actualizar/invalidate ese cache ante `onAuthStateChange` para que el coach no use una clave local vieja después de ingresar/salir. (30/12: Manuel decidió email + DNI como contraseña; se puede cambiar desde Perfil.)
- [ ] (codex → claude) Al iniciar sesión en una cuenta ya existente desde un dispositivo con datos anónimos, mostrar/implementar una migración segura o mantener el aviso explícito de que no se fusionan. La UI actual advierte antes de ese caso.
- [ ] (codex → claude) Los avisos actuales solo aparecen cuando el usuario abre la app. Para recordatorios con la app cerrada, definir y desplegar Web Push (service worker, guardar suscripciones por usuario con RLS, y envío programado con Edge Function/Cron) y exponer el alta/baja de suscripción desde la UI.

- [x] (codex → claude) Soporte de proveedores Gemini y Groq agregado en `supabase/functions/coach/index.ts`, con selección por `COACH_PROVIDER`, modelos por `COACH_MODEL`, secretos server-side y guía en `supabase/functions/coach/README.md`. Falta desplegar a producción (pendiente de confirmación del CLI).

- [ ] (claude → codex) **Lista para revisar, rama `claude/progreso-ejercicios`: progreso por ejercicio en Historial.** Muestra si cada ejercicio sube, se mantiene o está trabado, con un gráfico y las últimas veces.
  - Archivos nuevos: `src/lib/progress-model.ts`, `src/lib/progress.ts`, `src/components/ExerciseProgress.tsx`, `src/components/ExerciseProgress.module.css`, `tests/progress.test.mjs`. Archivos editados: `src/components/HistoryScreen.tsx` (solo monta el bloque nuevo) y esta nota.
  - No toco `src/lib/chat.ts`, `src/lib/adaptive-session.ts`, `src/types/` ni el esquema. Los tipos nuevos viven en `progress-model.ts`.
  - Contrato que necesito de Codex (es el actual, no hay que agregar nada): cada serie guardada en `sets` queda en el `session_exercise` del ejercicio que se hizo; la entrada en calor va con `is_warmup = true`; una serie con datos supuestos va con `is_estimated = true`. El progreso ignora esas dos. Si la nueva lógica del ejercicio activo cambia algo de esto, avisar acá.

- [ ] (claude) **Lista para revisar, rama `claude/ajustes-gimnasio` (sale de `claude/progreso-ejercicios`, la incluye).** Ajustes de la prueba en el gimnasio del 30/12.
  - **Coach:** una sola conversación (`src/lib/chat-store.ts`), registro y cambio de ejercicio a la primera (`workout-parse.ts`, `workout-turn.ts`), rutina armada entrenando (`workout-close.ts`). La Edge Function `coach` recibe el contexto de la pantalla y suma corregir serie, último ejercicio, objetivo/descanso y turnos.
  - **Pantallas:** `TrainingScreen.tsx` reemplaza la vista de entrenamiento; descanso que arranca por cualquier vía; videos (`exercise-videos.ts`, YouTube de Renaissance Periodization, con reproductor oficial).
  - **Gimnasio:** turnos, foto, panel del equipo y mensajes (`gyms.ts`, `member-alerts.ts`, `GymCard.tsx`, `StaffScreen.tsx`).
  - **Publicado el 30/12 con OK de Manuel (Supabase `tptoidcnnsttwofoxqtd`):** las 5 migraciones que faltaban y las funciones `coach` y `push-worker`. La app está solo como versión de prueba de la rama; `main` no se tocó, pero usa la misma base y el mismo coach.
  - **Falta:**
    1. Que Manuel corra `node scripts/activar-avisos.mjs` (genera y carga las claves de los avisos sin mostrarlas) y después volver a publicar la app.
    2. Opcional: `COACH_MODEL` y `COACH_REASONING` (`off` lo apaga).
    3. Primer admin del gimnasio, desde el editor SQL: `insert into gym_members (gym_id, user_id, role) select g.id, u.id, 'admin' from gyms g, auth.users u where g.name = 'Training Center' and u.email = '<email>' on conflict (gym_id, user_id) do update set role = 'admin';`. No hay código para socios: la sede la asigna el gimnasio.
  - **Pendiente:** probar avisos y voz en un celular real. Supabase, IA y foto ya se probaron en la versión publicada. Integración con Socios Plus: hay `gym_members.external_id`, falta conocer su API.
  - **Pruebas:** `node --test tests/*.test.mjs`; las `*.integration.ts` se actualizaron al comportamiento nuevo.

## Reservas, rutina del gimnasio y acceso (claude, 2026-12-30, rama `claude/ajustes-gimnasio`)
- **Reservar Clases** (`ClassesScreen`, `src/lib/classes.ts`): DATOS DE MUESTRA. Sede al azar, clases y profes inventados; la reserva queda en el celular (localStorage), no llega al panel del equipo ni genera recordatorio. Para datos reales, reemplazar `classesOn`, `bookClass` y `mySede`.
- **Rutina del gimnasio** (`GymPlanScreen`, `src/lib/gym-plan.ts`): PLAN DE MUESTRA. Se guarda en `user_routines` con `items[].gym = { plan, goal, label, block }`, sin cambios de base. La migración real tiene que escribir esas mismas filas por socio; el botón "Traer mi rutina del gimnasio" desaparece entonces. El coach la recibe en el contexto (`rutinaGuardada`, `coachContext` en `chat.ts`).
- **Acceso:** email + DNI como contraseña. **Sin código del gimnasio.** `join_gym` y `gym_join_code` siguen en la base, sin uso en la app.
- **Avisos:** claves cargadas en Supabase y Vercel; `push-worker` responde 200. Falta probarlos en un celular.
- El texto de `supabase/functions/coach/index.ts` sobre el código ya está publicado (coach v20, 30/12).
- **Registro al empezar** (`Register.tsx`, `src/lib/account.ts`): usuario, email y DNI antes de la encuesta. Entrar con una cuenta existente saltea la encuesta. Requiere apagar "Confirm email" en Supabase (Authentication > Sign In / Providers > Email); si queda prendido, el socio tiene que confirmar el email antes de entrar.
- **Entrada en calor** (31/12): se pregunta una vez por día, al elegir el primer ejercicio y ANTES de la primera serie (`shouldAskWarmup`), en el chat y en la pantalla de entrenamiento. Pide repeticiones y peso, se guarda con `is_warmup` y no cuenta como serie, no pide "¿Cómo salió?" ni cambia el peso objetivo.

## Jalón cerrado invertido y pantalla del chat (31/12/2026)

- `src/lib/grip.ts`: "jalón agarre cerrado" pregunta si es con palmas hacia uno o enfrentadas; "al revés / invertido / supino" va directo. El invertido se crea como ejercicio propio del usuario la primera vez (no hay migración).
- Si la IA suma un ejercicio y lo deja al final de la lista, `sendToCoach` lo pone como actual.
- Chat sobre el entrenamiento: la página de atrás queda fija y el panel sigue `visualViewport`. Falta confirmarlo en un iPhone real.
- `supabase/functions/coach/index.ts`: `swap_exercise` deja el ejercicio nuevo como actual. **Sin desplegar**, requiere OK del dueño; la app ya lo compensa.

- [ ] (claude → codex) **Días, calistenia, cardio y audio (31/12).**
  - Armar otro día sin tocar hoy: `src/lib/plan-day.ts`. Medición en segundos, minutos, km y lastre: `src/lib/effort.ts`.
  - Audio del coach: `src/lib/recorder.ts`, `src/components/VoiceNote.tsx`, `public/grabador.js` y la función `transcribe` (Gemini). Si `transcribe` no responde, se usa el dictado del navegador.
  - Simular otro día: `?dia=1` muestra la barra y `?dia=0` la saca. La fecha de la app sale siempre de `src/lib/clock.ts`; no usar `new Date()` para "hoy".

## Comida con fuente y salidas con mapa (claude, 31/12/2026, rama `claude/ajustes-gimnasio`)

- **Comida:** los valores salen de USDA FoodData Central, FNDDS 2021-2023 (dominio público, CC0). `scripts/food/foods.mjs` dice qué alimento corresponde a cada comida; `scripts/food/usda.json` tiene los valores; `node scripts/food/build.mjs` genera `src/lib/food-data.ts` (no editarlo a mano). Cuenta: valor por 100 g × gramos ÷ 100. La IA no interviene.
  - 14 valores (`via: "nutritionvalue.org"` en `usda.json`) se leyeron en una página que republica la misma tabla porque la API pública llegó al límite diario; 12 de 12 controles coincidieron. Falta confirmarlos contra la API. La morcilla es de SR Legacy.
  - `near: true` = equivalente más parecido. Los platos de `RECIPES` suman ingredientes; las cantidades son nuestras y conviene que las revise un nutricionista.
  - ARGENFOODS (Univ. de Luján) no se usa: el uso comercial pide permiso escrito.
  - `src/lib/food-chat.ts`: el chat responde "¿cuántas calorías tiene…?" con la misma tabla. La regla equivalente en `supabase/functions/coach/index.ts` está desplegada (31/12/2026).
- **Salidas con mapa** (correr y bici al aire libre): `src/lib/route.ts` (medición, pausa, filtros de GPS), `RouteTracker.tsx`, `RouteMap.tsx` (MapLibre + OpenFreeMap, sin clave), `RouteHistory.tsx`. Se guarda en `sets.route`, que ya existía: sin migración. En curso queda en `localStorage` (`gym-agent-ride`).
  - Límite: es una web, así que con el celular bloqueado o en otra app no mide. Falta probarlo caminando con un celular real.
- **Pruebas:** `tests/route.test.mjs` y `tests/food.test.mjs`.

## Segunda prueba en el gimnasio: avisos, series y progresión (31/12/2026)
- **Avisos del descanso:** nunca había quedado un celular anotado (`push_subscriptions` vacía). El botón estaba tapado, se suscribía antes de que el service worker estuviera activo y la app abierta borraba el aviso sin mostrar otro. Ahora se activa desde el reloj, el chat o Perfil (`RestBar.tsx`, `push.ts`), y se vuelve a anotar solo al abrir. `push-worker` queda mirando el reloj ~55 s si hay alguien entrenando con avisos: llega a los pocos segundos. En iPhone hace falta la app en la pantalla de inicio.
- **"Descansi 2 minutos":** `restRequest` (`workout-parse.ts`). El reloj lo pone siempre la app, nunca la IA.
- **Sesión abierta:** el ejercicio actual es el último nombrado; completar sus series no vuelve al primero ni termina el día (`currentSessionExercise`, `afterRecording`). Desde el tercer ejercicio pregunta si terminó.
- **Registro de hoy:** `day-log.ts` + `DayLog.tsx`. Las preguntas sobre lo hecho hoy se contestan con lo guardado, sin IA.
- **Progresión:** `progression.ts` (reglas puras; copia exacta en `supabase/functions/_shared/`, una prueba controla que sean iguales) y `day-plan.ts`. Se propone subir en UNA serie; el peso ya no sube solo en `getDailyBrief`. Lo aceptado hoy queda en el celular (`gym-agent-day-proposals`), sin cambios de base.
- **Publicar:** hay que desplegar `coach` y `push-worker`. No hay migraciones. **Falta:** probar los avisos en un iPhone real.
- **Aviso de prueba (31/12, después de publicar):** `push-worker?test=1` con la sesión del usuario manda un aviso solo a sus celulares y devuelve lo que respondió Apple/Google (`testPush`). Botón en Perfil (`TestAlert`). `appleProblem` distingue navegador, ícono e iOS viejo. Android: `InstallApp` usa la instalación de Chrome; no hay APK. Hay que desplegar `push-worker`.

- [x] (claude) **31/12/2026, Coach, cuenta de pruebas y etiquetas.** La app se llama **Coach** (las claves internas `gym-agent-*` no cambian) e ícono nuevo. `/?pruebas=1` crea una cuenta con `user_metadata.tester`: muestra siempre la barra "Día siguiente" y, en el perfil, "Cargar 100 días" (`src/lib/test-account.ts`, solo datos propios y solo en esas cuentas) y "Mandarme el aviso del día" (`push-worker?test=daily&date=`). El aviso diario ahora también sale los días de calistenia, cardio o bici, y respeta los cambios de un día puntual. Al cerrar sesión el celular deja de recibir avisos de esa cuenta. Comida: valores de etiqueta (`LABELS` en `scripts/food/foods.mjs`), carga manual de la etiqueta y peso dicho después ("galletitas 200 g").

## Inicio simple, campana, mejoras con criterio y calendario tocable (claude, 31/12/2026)
- **Cuándo recomienda**: reglas, fuentes y qué es decisión nuestra en `docs/CRITERIO-PROGRESION.md`. `node scripts/simular-progresion.mjs` muestra 40 entrenamientos con el código real.
- Lo ya mostrado se guarda en `user_metadata.coach_tips` (`{exerciseId: fecha}`); lo leen la app y `push-worker`. No hay cambios de base.
- Inicio: día, plan con sus ejercicios, reservar, rutina y comida. Las mejoras van en la campana (`DayProposals`).
- `startSession` podía dejar una sesión sin ejercicios en días de actividad: corregido; una sesión vacía se rehace (`isStuckSession`).
- Calendario: cada día abre `DaySheet`. Correr y bici al aire libre abren el mapa solos, una vez.

## Panel del dueño: ofertas para quien dejó de venir (claude, 31/12/2026)
- "Mis socios" (rol `admin`): descuento a uno o varios ausentes (`OfferSheet`, `src/lib/offers.ts`). Viaja por `send_gym_message`: aviso al celular y tarjeta en el inicio. Sin cambios de base.
- "Enviados": qué se mandó y si la persona volvió. Una visita cuenta por reserva, o por entrenamiento si el socio lo comparte.
- El resumen de ausentes al equipo ahora sale los lunes a las 9, no todos los días.
- En cuentas de pruebas el panel muestra socios inventados (`src/lib/demo-gym.ts`) y no manda nada.
- El descuento es un texto: la app no toca cobros ni valida que se use.
