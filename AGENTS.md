# Instrucciones para agentes de código (Claude, ChatGPT/Codex, otros)

Leé esto ANTES de tocar nada. Hay más de un agente trabajando en paralelo sobre este repo.

## Reglas de convivencia
1. **Una rama por agente.** Claude: `claude/<tarea>`. ChatGPT/Codex: `codex/<tarea>`. Nunca commitear directo a `main` salvo el humano.
2. **Ownership por carpeta** (ver tabla en `docs/COORDINATION.md`). No edites archivos de una carpeta ajena; si necesitás un cambio, pedilo en `docs/HANDOFF.md`.
3. **Antes de empezar:** `git pull --rebase origin main`, leé `docs/COORDINATION.md` y `docs/HANDOFF.md`.
4. **Commits chicos y frecuentes** (uno por feature/cambio). Las reglas del evento miran el historial de commits.
5. **Contratos primero:** esquema de DB (`supabase/migrations/`) y tipos compartidos (`src/types/`) tienen un solo dueño.
6. **Nunca** commitear `.env*` ni keys. La `service_role` jamás va al frontend.
7. Al terminar una tarea: push de tu rama y avisar al humano para que mergee.

## Reglas del evento (Supabase Builder Day)
- Todo el código se escribe hoy, durante el evento. Nada pre-armado.
- Debe usar al menos una feature real de Supabase (DB, Auth, Storage, Edge Functions o Realtime).
- Repo público, app desplegada con URL pública, título/descripción/icono en el `<head>` del sitio.
- Una feature principal clara y que se explique sola en pocos segundos.
