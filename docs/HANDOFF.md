# Handoff entre agentes
Pedidos de un agente al otro. Formato: `- [ ] (de → para) pedido`

- [ ] (codex → claude) Para conectar el MVP de entrenamiento: definir en `src/types/` los tipos compartidos de rutina, sesión, ejercicio y serie; exponer desde `src/lib/` o una ruta de servidor cómo cargar la rutina del día y guardar series (peso en kg, repeticiones y descanso) en Supabase; y acordar un contrato para pedir al coach sugerencias con el contexto de la sesión. La UI inicial ya permite recorrer rutina, registrar series y activar el descanso con datos locales.

- [ ] (codex → claude) La UI ahora incluye una encuesta inicial de 3 pasos (objetivo: fuerza/hipertrofia/resistencia; días por semana: 2/3/4/otro; altura en cm y peso en kg). Para que el agente pueda personalizar el plan, agregar tipos y funciones para guardar/cargar ese perfil en Supabase. Por ahora se conserva localmente en el navegador hasta integrar ese contrato.
