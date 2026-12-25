import test from "node:test";
import assert from "node:assert/strict";
import { currentSessionExercise, matchCatalog, parsePerformed, primaryMuscle, replacementFor, reportsExercise } from "../src/lib/adaptive.ts";

const exercise = (id, name, muscleGroup, swapGroup, aliases = []) => ({ id, name, muscleGroup, swapGroup, aliases });
const row = (e, position, sets = [], targetSets = 3) => ({ id: `session-${e.id}`, exercise: e, position, sets, targetSets });
const lateral = exercise("l", "Elevaciones laterales", "Hombros", "hombro_lateral");
const cable = exercise("c", "Elevaciones laterales en polea", "Hombros", "hombro_lateral");
const rowBack = exercise("r", "Remo sentado", "Espalda", "espalda_horizontal");
const pull = exercise("p", "Jalón al pecho", "Espalda", "espalda_vertical");
const back2 = exercise("b", "Remo con barra", "Espalda", "espalda_horizontal");
const curl = exercise("u", "Curl de bíceps", "Brazos", "biceps");
const curl2 = exercise("v", "Curl martillo", "Brazos", "biceps");

test("reconoce vuelos laterales con errores de dictado sin confundir polea", () => {
  assert.equal(matchCatalog("hice una serie de vuelos llaterales 7,5 kg", [lateral, cable])?.id, "l");
  assert.equal(matchCatalog("hice elevaciones laterales en polea", [lateral, cable])?.id, "c");
});

test("separa series hechas, repeticiones y kilos por mancuerna", () => {
  assert.deepEqual(parsePerformed("hice 1 serie recien de vuelos laterales 7,5 kg 12 repeticiones"), { sets: 1, reps: 12, weightKg: 7.5 });
  assert.deepEqual(parsePerformed("hice 3 series de 8 con 40 kg"), { sets: 3, reps: 8, weightKg: 40 });
  assert.deepEqual(parsePerformed("hice 2 series de remo"), { sets: 2, reps: null, weightKg: null });
});

test("reconoce el dictado coloquial en todas las modalidades", () => {
  for (const text of ["recién termino sentadillas", "recién terminé press plano", "hice dominadas", "corrí 20 minutos", "acabo de hacer flexiones"]) {
    assert.equal(reportsExercise(text), true, text);
  }
  assert.equal(reportsExercise("mañana voy a hacer sentadillas"), false);
  assert.equal(parsePerformed("corrí 20 minutos").reps, 20);
  const squat = exercise("s", "Sentadilla", "Piernas", "pierna_sentadilla");
  assert.equal(matchCatalog("recién termino sentadillas", [squat, lateral])?.id, "s");
});

test("equilibra espalda, bíceps y hombros sin tocar lo registrado", () => {
  const rows = [row(rowBack, 1), row(pull, 2), row(back2, 3), row(curl, 4), row(curl2, 5)];
  assert.equal(primaryMuscle(lateral), "hombros");
  assert.equal(primaryMuscle(curl), "biceps");
  assert.equal(replacementFor(lateral, rows)?.exercise.muscleGroup, "Espalda");
  const protectedIds = new Set(rows.slice(0, 3).map((r) => r.id));
  assert.equal(replacementFor(lateral, rows, protectedIds)?.exercise.swapGroup, "biceps");
});

test("la pantalla sigue la posición activa y no termina si desconoce el objetivo", () => {
  const first = row(rowBack, 1);
  const last = row(lateral, 0, [{ createdAt: "2026-12-24T12:00:00Z" }], 0);
  assert.equal(currentSessionExercise({ exercises: [first, last] })?.id, last.id);
  last.targetSets = 1;
  assert.equal(currentSessionExercise({ exercises: [first, last] })?.id, first.id);
});
