# Checklist final (T-40 min)

## Hecho (backend/agente, en main salvo lo marcado)
- [x] Supabase: esquema, RLS, auth anónima, seed de 25 ejercicios
- [x] Plan semanal + propuesta diaria proactiva ("¿subís 2,5 kg en Press banca?")
- [x] Registro por voz es-AR (parser + comandos "ocupada"/"terminé")
- [x] Coach por reglas (Fácil/Justo/Duro), swap por equivalente, resumen
- [x] Preferencias (qué ve el usuario), calendario, historial, racha
- [ ] Fixes de claude/lab → main (carrera de prefs, voz con defaults)

## Falta
### UI (Codex) — lo que más pesa
- [ ] Home "Hoy" con bootAgent(): propuesta, racha, semana
- [ ] Estado "No hay rutinas cargadas" + botón cargar
- [ ] Botones Fácil/Justo/Duro + "Máquina ocupada"
- [ ] Micrófono (interpretVoice/logVoiceEntry) con aviso de lo asumido
- [ ] Calendario (lista y mes) con getCalendar
- [ ] "Tu pantalla": switches de prefs.visible + plan semanal
- [ ] Resumen final

### Claude
- [ ] Deshacer última serie (corregir errores de voz)
- [ ] Merge de la rama de Codex + probar en la URL pública
- [ ] Guion del pitch (3 min) y datos de demo

### Humano
- [ ] Enviar el proyecto en la plataforma (URL pública + repo + proyecto Supabase)
- [ ] Probar en el celular con Chrome (voz)

## Opcional (solo si sobra)
- [ ] Coach con LLM (requiere API key)
- [ ] Push con la app cerrada (no entra)
