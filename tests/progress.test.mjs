import test from "node:test";
import assert from "node:assert/strict";
import { buildProgress } from "../src/lib/progress-model.ts";

const entry = (date, sets, name = "Press banca") => ({ exerciseId: name, name, date: `2026-12-${date}`, sets: sets.map(([weightKg, reps]) => ({ weightKg, reps })) });
const one = (...entries) => buildProgress(entries)[0];

test("toma la mejor serie del día y junta sesiones de la misma fecha", () => {
  const p = one(entry("08", [[42.5, 6]]), entry("01", [[40, 8], [40, 10]]), entry("01", [[37.5, 12]]));
  assert.deepEqual(p.points, [{ date: "2026-12-01", weightKg: 40, reps: 10 }, { date: "2026-12-08", weightKg: 42.5, reps: 6 }]);
  assert.equal(p.change, 2.5);
  assert.equal(p.status, "up");
});

test("más repeticiones con el mismo peso cuenta como mejora", () => {
  assert.equal(one(entry("01", [[40, 8]]), entry("03", [[40, 9]])).status, "up");
});

test("marca trabado recién a la tercera vez sin mejorar", () => {
  const days = [entry("01", [[40, 8]]), entry("03", [[40, 8]]), entry("05", [[37.5, 8]]), entry("07", [[40, 7]])];
  assert.equal(one(...days.slice(0, 3)).status, "steady");
  assert.equal(one(...days).status, "stuck");
  assert.equal(one(...days).sinceBest, 3);
});

test("en asistidos, menos ayuda es mejor", () => {
  const p = one(entry("01", [[30, 8]], "Dominadas asistidas"), entry("03", [[30, 8], [25, 6]], "Dominadas asistidas"));
  assert.equal(p.metric, "assist");
  assert.equal(p.change, -5);
  assert.equal(p.status, "up");
});

test("sin peso usa repeticiones, y con una sola vez no opina", () => {
  const p = one(entry("01", [[0, 10], [0, 12]], "Flexiones"));
  assert.equal(p.metric, "reps");
  assert.equal(p.points[0].reps, 12);
  assert.equal(p.status, "new");
});

test("ignora ejercicios sin series y ordena por los más hechos", () => {
  const list = buildProgress([entry("01", [[20, 8]], "Remo"), entry("01", [[40, 8]]), entry("03", [[40, 8]]), entry("03", [], "Prensa")]);
  assert.deepEqual(list.map((p) => p.name), ["Press banca", "Remo"]);
});
