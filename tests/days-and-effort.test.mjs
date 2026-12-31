// Otro día, calistenia, cardio y audio.
import test from "node:test";
import assert from "node:assert/strict";
import "./alias.mjs";

const { laterDate } = await import("../src/lib/plan-day.ts");
const { dayStats, effortLabel, effortTotals, isTimed } = await import("../src/lib/effort.ts");
const { cardioMetrics } = await import("../src/lib/cardio.ts");
const { isStarting, parseSpokenSet } = await import("../src/lib/workout-parse.ts");
const { encodeWav } = await import("../src/lib/recorder.ts");
const { buildProgress } = await import("../src/lib/progress-model.ts");

test("otro día puntual, sin confundirlo con hoy ni con todas las semanas", () => {
  const jueves = "2026-12-31";
  assert.equal(laterDate("Mañana voy a hacer calistenia", jueves), "2027-01-01");
  assert.equal(laterDate("pasado mañana corro", jueves), "2027-01-02");
  assert.equal(laterDate("el lunes piernas", jueves), "2027-01-04");
  for (const t of ["hoy hago calistenia", "a la mañana hice pecho", "los lunes calistenia", "voy a hacer flexiones"]) assert.equal(laterDate(t, jueves), null, t);
});

const plank = { name: "Plancha", modality: "calisthenics" }, run = { name: "Correr", modality: "cardio" }, pull = { name: "Dominadas", modality: "calisthenics" };
test("cada ejercicio se lee en su medida", () => {
  assert.ok(isTimed(plank)); assert.ok(!isTimed(pull));
  assert.equal(effortLabel(plank, { reps: 45, weightKg: 0 }), "45 segundos");
  assert.equal(effortLabel(pull, { reps: 8, weightKg: 10 }), "8 repeticiones con 10 kg de lastre");
  assert.equal(effortLabel(run, { reps: 30, weightKg: 0, durationSeconds: 1800, distanceKm: 5 }), "30 min, 5 km (6:00 por km)");
  assert.equal(effortLabel({ name: "Press banca", modality: "weights" }, { reps: 8, weightKg: 42.5 }), "8 × 42,5 kg");
});

test("el resumen del día no muestra 0 kg", () => {
  const cardio = effortTotals([{ exercise: run, sets: [{ reps: 30, weightKg: 0, durationSeconds: 1800, distanceKm: 5 }] }]);
  assert.deepEqual(dayStats({ sets: 1, volumeKg: 0, ...cardio }), ["30 min, 5 km"]);
  const body = effortTotals([{ exercise: pull, sets: [{ reps: 8, weightKg: 0 }] }, { exercise: plank, sets: [{ reps: 60, weightKg: 0 }] }]);
  assert.deepEqual(dayStats({ sets: 2, volumeKg: 0, ...body }), ["2 series", "8 repes"]);
});

test("tiempos y distancias como se dicen", () => {
  assert.equal(cardioMetrics("caminé media hora").durationSeconds, 1800);
  assert.equal(cardioMetrics("una hora y media").durationSeconds, 5400);
  assert.equal(cardioMetrics("minuto y medio").durationSeconds, 90);
  assert.deepEqual(cardioMetrics("corrí 5 km en 28 minutos"), { durationSeconds: 1680, distanceKm: 5 });
  assert.equal(cardioMetrics("nadé 1000 metros").distanceKm, 1);
  assert.equal(parseSpokenSet("8 con 40 kilos").durationSeconds, undefined);
  assert.ok(isStarting("ahora corro 20 minutos")); assert.ok(!isStarting("corrí 20 minutos"));
});

test("progreso de cardio por distancia, sin tratarlo como estancado", () => {
  const entry = (date, km) => ({ exerciseId: "r", name: "Correr", date, cardio: "km", sets: [{ reps: 30, weightKg: km }] });
  const [p] = buildProgress([entry("2026-12-01", 5), entry("2026-12-05", 4), entry("2026-12-09", 4), entry("2026-12-12", 4), entry("2026-12-15", 4)]);
  assert.equal(p.metric, "km"); assert.equal(p.status, "steady"); assert.equal(p.change, -1);
});

test("el audio sale en WAV mono de 16 kHz", () => {
  for (const rate of [48000, 44100, 16000]) {
    const blocks = Array.from({ length: Math.ceil(rate / 2048) }, () => new Float32Array(2048).fill(0.5)), view = new DataView(encodeWav(blocks, rate));
    assert.equal(String.fromCharCode(...new Uint8Array(view.buffer, 0, 4)), "RIFF");
    assert.equal(view.getUint32(24, true), 16000);
    assert.equal(view.getUint32(40, true), view.byteLength - 44);
    assert.ok(Math.abs(view.getInt16(44 + 200, true) - 0.5 * 0x7fff) < 2);
  }
});
