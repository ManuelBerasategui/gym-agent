# Cuándo recomienda subir el Coach

Código: `src/lib/progression.ts` (la app) y su copia exacta en `supabase/functions/_shared/progression.ts` (el aviso del celular).
Para verlo funcionar: `node scripts/simular-progresion.mjs`. Usa el mismo código, sobre 40 entrenamientos inventados.

## Reglas

| Tipo | Cuándo recomienda | Qué recomienda |
|---|---|---|
| Pesas | 3 sesiones seguidas, mismo peso, todas las series llegan a las repeticiones buscadas | Una sola serie con más peso (hasta 10 % más, o el salto más chico que exista en ese equipo) |
| Pesas, quedando cerca | 4 sesiones seguidas, mismo peso, todas las series a 2 repeticiones o menos del objetivo | Lo mismo |
| Pesas, trabado | 4 sesiones iguales sin acercarse al objetivo | El mismo peso y 1 repetición más en una serie |
| Calistenia | 3 sesiones seguidas con todas las series cumplidas | 1 o 2 repeticiones más (5 segundos si se aguanta), primero en una serie |
| Cardio con distancia | 5 sesiones, dentro de 70 días | La misma distancia de siempre, 3 % más rápido que el promedio de esas 5 |
| Cardio sin distancia | 5 sesiones, dentro de 70 días | 5 % más de tiempo, sin pasar el 10 % de la más larga |

Nunca recomienda si la última vez marcó "Dura".

**Frecuencia:** como mucho 2 novedades por día; nunca dos días seguidos; después de una, 3 días de silencio (al segundo día solo pasa algo que ya viene esperando 2 sesiones de más); lo mismo no se repite antes de 14 días. Una subida que ya empezó sigue sola (una serie, dos, todas) y no cuenta como novedad.

## Qué respalda cada parte

- **Subir entre 2 y 10 % cuando se superan por 1 o 2 las repeticiones buscadas.** Colegio Americano de Medicina del Deporte (ACSM), 2009. https://pubmed.ncbi.nlm.nih.gov/19204579/
- **La sobrecarga progresiva sostiene las mejoras a largo plazo, pero no es obligatoria para tener beneficios.** ACSM, 2026, reemplaza al de 2009. No fija un número de sesiones para subir. https://pmc.ncbi.nlm.nih.gov/articles/PMC12965823/
- **Sumar repeticiones con el mismo peso también hace progresar.** Plotkin y otros, 2022: 43 personas entrenadas, 8 semanas; resultados parecidos entre subir peso y subir repeticiones. https://pmc.ncbi.nlm.nih.gov/articles/PMC9528903/
- **Al correr, no pasar en una salida el 10 % de la más larga de los últimos 30 días.** Frandsen y otros, 2025: 5.205 corredores; pasarse se asoció con más lesiones. https://pmc.ncbi.nlm.nih.gov/articles/PMC12421110/
- **Aumentar de a poco la intensidad y el volumen puede reducir los riesgos del ejercicio.** ACSM, 2011. https://pubmed.ncbi.nlm.nih.gov/21694556/

## Qué es decisión nuestra (no sale de un estudio)

- Esperar 3 o 4 sesiones. ACSM 2009 permite subir antes; elegimos ser más prudentes para que la mejora esté confirmada.
- Probar primero en una sola serie.
- El 3 % y el 5 % en cardio, y comparar con 5 sesiones.
- El tope de 2 por día, los 3 días de silencio y los 14 días sin repetir.

Son orientaciones para adultos sanos. No reemplazan a un profe ni a un médico, sobre todo con dolor, lesiones o embarazo.
