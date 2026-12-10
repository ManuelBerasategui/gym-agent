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

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
