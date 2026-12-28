# Proveedores de IA del coach

La Edge Function `coach` admite Gemini, Groq y los proveedores previos. Las claves se configuran como secretos de Supabase; nunca van en Next.js, el navegador ni el repositorio.

## Gemini (demo)

1. Creá una API key en [Google AI Studio](https://aistudio.google.com/apikey).
2. En Supabase Dashboard → Edge Functions → Secrets, agregá:
   - `GEMINI_API_KEY`: la clave creada en AI Studio.
   - `COACH_PROVIDER`: `gemini`.
   - `COACH_MODEL`: `gemini-3.5-flash-lite`.
3. Desplegá la función `coach`.

Gemini Free tiene cuotas limitadas por proyecto. Google indica que puede usar el contenido de ese nivel para mejorar sus productos. Para esta prueba, usá un perfil y mensajes ficticios; no cargues datos identificables ni de socios reales. Antes de una prueba con personas, revisá las condiciones y configurá un nivel que no use los prompts para mejora.

## Groq (alternativa)

Configurá `GROQ_API_KEY`, `COACH_PROVIDER=groq` y `COACH_MODEL=openai/gpt-oss-120b` en los secretos de Supabase. Sus límites dependen de la organización y el modelo; comprobá los valores vigentes en Groq Console.

## Publicar

Desde la raíz del repo, desplegá `coach` en el proyecto Supabase `tptoidcnnsttwofoxqtd`. Si no hay key válida, la app sigue respondiendo con su flujo local de reglas. Si el proveedor devuelve un error o agota la cuota, el cliente también vuelve a ese flujo.
