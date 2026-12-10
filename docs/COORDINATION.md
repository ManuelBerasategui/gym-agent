# Coordinación multi-agente

Medio compartido = este repo en GitHub. Los agentes no se hablan entre sí: el humano reparte prompts y el repo evita pisadas.

## Ownership (completar al definir la idea)
| Carpeta / archivo            | Dueño   | Notas |
|------------------------------|---------|-------|
| `supabase/` (migraciones, functions) | Claude  | Esquema = contrato |
| `src/types/`                 | Claude  | Tipos compartidos |
| `src/app/` (UI, páginas)     | ChatGPT | Consume tipos, no los edita |
| `src/lib/`                   | (definir) | |
| `docs/`                      | Humano  | |

## Flujo
1. Humano define tarea + dueño → manda prompt al agente correspondiente.
2. Agente trabaja en su rama, commitea seguido, pushea.
3. Humano mergea a `main` (o pide PR). El otro agente hace `git pull --rebase origin main`.
4. Si un agente necesita algo del territorio del otro → lo escribe en `docs/HANDOFF.md`.
