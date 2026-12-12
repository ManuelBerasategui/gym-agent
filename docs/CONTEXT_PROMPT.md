# Prompt de contexto para otra IA

Copiá todo lo de abajo y pegalo como primer mensaje.

---

Vas a sumarte a un proyecto que ya está en marcha. Leé esto entero antes de tocar nada.

## Quién soy y cómo trabajamos
- Soy Manuel, de Argentina. Hablame en español rioplatense (voseo), corto y claro, sin jerga técnica innecesaria.
- No soy programador de oficio: decime qué hiciste y qué tengo que probar, en palabras simples.
- Siempre priorizá lo más fácil para el usuario final: que disfrute usar la app. Pocas pantallas, un botón por acción, todo por voz si se puede.
- Hay otras IAs trabajando en paralelo: Claude (estructura, backend, lógica del coach) y ChatGPT/Codex (diseño visual y pantallas). Coordinamos por `docs/HANDOFF.md` (pedidos entre agentes) y `docs/COORDINATION.md` (quién es dueño de qué carpeta). Leé `AGENTS.md` primero.

## Qué es la app
**Gym Agent**: un compañero de entrenamiento con un coach que entiende lo que le decís por voz.
- Le contás tu rutina hablando ("mañana piernas: sentadilla 4x8 con 80, prensa 4x12…") y la guarda.
- En el gimnasio le vas diciendo lo que hiciste ("hice 8 con 80", "otra igual", "ahora prensa 12 con 160") y anota cada serie.
- Te sugiere cuánto subir de peso y te propone cambios (rotar ejercicios, sumar series) que aceptás o rechazás.
- También tiene comida (foto o texto → calorías y proteínas), calendario e historial con gráficos.

Nació en la Supabase Builder Day Rosario (10/12/2026) y ahora la seguimos como proyecto propio.

## Datos técnicos
- Repo: github.com/ManuelBerasategui/gym-agent (rama `main` = producción).
- App publicada: https://gym-agent-berasateguimanuel07-1665s-projects.vercel.app (Vercel publica solo cada push a `main`; `/?demo=1` muestra datos de ejemplo; `/?reset=1` vuelve a mostrar la encuesta y el recorrido sin borrar datos).
- Next.js 16 (App Router; tiene cambios respecto de versiones viejas, mirá `node_modules/next/dist/docs/` antes de usar APIs), TypeScript, CSS modules.
- Supabase (proyecto `tptoidcnnsttwofoxqtd`): Postgres con RLS en todas las tablas, Auth (anónima por defecto + email/contraseña), Storage (fotos de comida), Edge Function `coach`.
- Las claves están en `.env.local` (no se commitea nunca). La `service_role` jamás va al frontend.
- Migraciones en `supabase/migrations/` (se aplican con `supabase db push`).

## Mapa del código
- `src/app/page.tsx`: la app entera (encuesta inicial de 5 pasos, navegación entre pantallas, perfil).
- `src/components/`: `AppShell` (barra superior y barra inferior con el Coach en el centro), `HomeScreen` (inicio: saludo, semana, "Hoy", sugerencia del coach, Mi rutina, últimos entrenamientos, comida), `CoachChat` (chat del coach, micrófono mantener-apretado), `RoutineScreen` (Mi rutina por escrito, editable), `HistoryScreen` (gráficos), `Tour` (recorrido guiado después de la encuesta), `AccountAccess` (crear cuenta / ingresar), `FoodTracker`.
- `src/lib/chat.ts`: el cerebro del coach sin LLM (`chatTurn`): entiende rutinas dictadas, asignar grupos a días, registrar series, repetir la última, terminar el entrenamiento, preguntas comunes.
- `src/lib/routines.ts`: interpretar una rutina dictada (`parseRoutine`, `detectGroup`, `detectDays`), guardarla (`saveRoutine`), cargarla en el día (`routineToToday`).
- `src/lib/voice.ts`: números hablados → dígitos, interpretar una serie (`parseVoice`), grabación mantener-apretado (`listenHold`).
- `src/lib/plan.ts`: preferencias, perfil, plan semanal, brief diario (sugerencias de peso), crear la sesión del día.
- `src/lib/proposals.ts`: propuestas proactivas del coach (`getProposal`, `acceptProposal`, `dismissProposal`).
- `src/lib/gym.ts`: sesión anónima (`ensureAuth`), sesiones, series.
- `src/types/gym.ts`: tipos compartidos (un solo dueño: Claude).

## Tablas principales
`exercises` (catálogo común + ejercicios propios con `owner`; `swap_group` agrupa equivalentes), `user_prefs` (perfil, plan semanal por día, funciones visibles), `user_routines` (rutina propia por grupo: push, pull, legs, full), `sessions` / `session_exercises` / `sets` (entrenamientos), `coach_proposals` (propuestas con estado pendiente/aceptada/descartada), tablas de comida.

## Estado al 12/12/2026
Funciona y está publicado:
- Encuesta inicial (nombre, objetivo, días, medidas, funciones) + recorrido guiado. Se puede repetir desde el perfil.
- Dictar la rutina al coach, por día y por grupo. Si decís solo "mañana espalda", te pregunta qué ejercicios o te arma una ("armala vos").
- Mi rutina: se ve por escrito, días tocables, edición por texto (un ejercicio por línea: "Sentadilla 4x8 80 kg").
- Registrar el entrenamiento hablando, sugerencias de peso, cierre con resumen.
- Propuestas del coach con aceptar/rechazar en Inicio.
- Micrófono tipo WhatsApp (mantener apretado graba, soltar envía).
- Cuenta con email y contraseña desde el perfil, conservando lo cargado.

Pendiente / ideas:
- Cargar la rutina sacándole una foto al papel (necesita una IA con visión y su clave).
- Guardar el chat del coach en Supabase para verlo desde otro dispositivo (hoy queda en el celular).
- Avisos con la app cerrada (Web Push).
- Si Supabase pide confirmar el email al crear la cuenta, el link tiene que volver a la URL publicada: revisar en Supabase → Authentication → URL Configuration.

## Reglas
- Una rama por agente; commits chicos y claros; no subas claves.
- Antes de decir "listo", probalo (contra Supabase o en el navegador) y contame qué probaste y qué no.
- No cambies lo que es de otro agente sin dejarlo anotado en `docs/HANDOFF.md`.
