import "./alias.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const { restRequest } = await import("../src/lib/workout-parse.ts");
const { currentSessionExercise } = await import("../src/lib/adaptive.ts");
const { answerDayLog, dayLog } = await import("../src/lib/day-log.ts");
const { isRaisedSet, progressionFor, weightJump } = await import("../src/lib/progression.ts");

test("descansos dichos como en el gimnasio", () => {
  for (const [text, seconds] of [["Descansi 2 minutos", 120], ["Voy a descansar 2 minutos", 120], ["descansé 2 minutos", 120], ["descanso un minuto y medio", 90], ["descanzo 90", 90], ["descanso 2", 120],
    ["poneme 2 minutos de descanso", 120], ["Descanso 1:30", 90], ["voy a descansar un minuto", 60], ["2 minutos de descanso", 120], ["descanso medio minuto", 30], ["voy a descansar", null], ["descanso", null], ["poné el reloj", null], ["Descanso un toque", null], ["cortá el descanso", 0], ["saltear descanso", 0]])
    assert.deepEqual(restRequest(text), { seconds, rest: "" }, text);
  for (const text of ["mañana descanso", "hoy descanso", "¿descanso poco si descanso 40 segundos?", "¿cuánto descanso entre series?", "no voy a descansar", "ya descansé 2 minutos", "los domingos descanso", "hice 10 con 40"]) assert.equal(restRequest(text), null, text);
  assert.deepEqual(restRequest("Hice 10 con 40, descanso 2 minutos"), { seconds: 120, rest: "Hice 10 con 40" });
  assert.deepEqual(restRequest("hice 8 con 45 y voy a descansar un minuto"), { seconds: 60, rest: "hice 8 con 45" });
  assert.deepEqual(restRequest("terminé la serie, descanso"), { seconds: null, rest: "terminé la serie" });
});

let clock = 0;
const ex = (id, name, { sets = [], target = 0, position = 0, stopped = false, modality = "weights", aliases = [], warmupDone = false } = {}) => ({
  id, sessionId: "s", position, targetSets: target, targetReps: 10, targetWeightKg: 40, restSeconds: 90, stoppedEarly: stopped, warmupDone, warmupChecked: true, previous: null,
  exercise: { id: `x-${id}`, name, muscleGroup: "Espalda", swapGroup: "", defaultSets: 3, defaultReps: 10, defaultWeightKg: 20, restSeconds: 90, aliases, modality, equipment: "machine" },
  sets: sets.map(([reps, weightKg], i) => ({ id: `${id}${i}`, sessionExerciseId: id, setNumber: i + 1, reps, weightKg, createdAt: new Date(1e12 + clock++ * 6e4).toISOString() })),
});
const session = (title, exercises) => ({ id: "s", title, date: "2026-12-31", status: "active", exercises });

test("sin rutina armada no vuelve al primer ejercicio ni se da por terminado", () => {
  const first = ex("a", "Jalón al pecho", { sets: [[10, 50], [10, 50]], position: 0 });
  const second = ex("b", "Remo sentado", { sets: [[10, 40], [10, 40], [9, 40]], target: 3, position: -1 });
  const open = session("Armando mi rutina", [first, second]);
  assert.equal(currentSessionExercise(open).id, "b", "completó 3 de 3 y sigue en el mismo");
  assert.equal(currentSessionExercise(session("Armando mi rutina", [first, { ...second, stoppedEarly: true }])), null, "lo terminó: falta que diga cuál sigue");
  assert.equal(currentSessionExercise(session("Armando mi rutina", [first, second, ex("c", "Curl femoral", { position: 1 })])).id, "b", "uno que quedó suelto sin series no se cuela");
  assert.equal(currentSessionExercise(session("Armando mi rutina", [first, second, ex("c", "Curl de bíceps", { target: 3, position: 1 })])).id, "c", "uno anunciado con sus series sí sigue");
  assert.equal(currentSessionExercise(session("Espalda", [{ ...first, targetSets: 3 }, second])).id, "a", "con rutina, lo pendiente sigue pendiente");
});

test("registro de hoy", () => {
  const remo = ex("a", "Remo sentado", { sets: [[10, 40], [8, 45]], warmupDone: true }), curl = ex("b", "Curl de bíceps con barra", { sets: [[12, 20], [10, 22.5], [10, 22.5]], aliases: ["curl con barra"] });
  const s = session("Armando mi rutina", [curl, remo, ex("c", "Prensa")]), catalog = s.exercises.map((e) => e.exercise), ask = (t, on = s) => answerDayLog(t, on, catalog);
  assert.deepEqual(dayLog(s).map((e) => [e.name, e.sets.length, e.warmup]), [["Remo sentado", 2, true], ["Curl de bíceps con barra", 3, false]]);
  assert.match(ask("Cuantas series hice en curl de bicep?"), /^Hoy hiciste 3 series de Curl de bíceps con barra\.\n1\.ª: 12 repeticiones × 20 kg\n2\.ª: 10 repeticiones × 22,5 kg/);
  assert.equal(ask("¿Con cuánto peso hice la primera serie de remo?"), "La 1.ª de Remo sentado: 10 repeticiones × 40 kg.");
  assert.match(ask("¿cuántas repes hice en la cuarta de remo?"), /llevás 2 series\. La 4\.ª todavía no está anotada/);
  assert.match(ask("¿cuántas series llevo?"), /3 series de Curl[\s\S]*En total hoy: 5 series en 2 ejercicios/);
  assert.match(ask("¿Qué hice hoy?"), /Remo sentado\n1\.ª[\s\S]*Curl de bíceps con barra\n1\.ª/);
  assert.match(ask("mostrame el registro de hoy"), /En total hoy: 5 series/);
  assert.match(ask("¿cuántas series hice de prensa?"), /no tengo ninguna serie anotada de Prensa/);
  assert.match(ask("¿qué hice hoy?", session("Armando mi rutina", [])), /todavía no tengo ninguna/);
  for (const t of ["¿Cuántas series tengo que hacer?", "¿cuánto levanté la semana pasada en remo?", "¿cuántas series me faltan?", "hice 10 con 40", "¿cuánto hice en sentadilla la vez pasada?", "¿está bien lo que hice?", "¿qué me conviene hacer hoy?", "¿cuántas calorías llevo hoy?", "¿cómo se hace el remo?"]) assert.equal(ask(t), null, t);
});

const plan = (days, extra = {}) => progressionFor({ exerciseId: "x", name: "Remo sentado", modality: "weights", equipment: "machine", sets: 3, reps: 10, days, ...extra });
const day = (date, ...sets) => ({ date, sets: sets.map(([reps, weightKg, feel]) => ({ reps, weightKg, feel })) });

test("propone subir en una sola serie, según el historial", () => {
  // El caso que contó: 40 kg hace tres meses, siempre entre 8 y 10.
  const p = plan([day("2026-09-28", [10, 40], [9, 40], [8, 40]), day("2026-11-05", [10, 40], [9, 40], [8, 40]), day("2026-12-24", [10, 40], [10, 40], [8, 40])]);
  assert.deepEqual([p.kind, p.setsWith, p.ofSets, p.from, p.to], ["weight", 1, 3, 40, 45]);
  assert.equal(p.message, "En Remo sentado, hacé una de las 3 series con 45 kg: 5 más de lo que venís haciendo.");
  assert.equal(p.reason, "Hace 3 meses que hacés 40 kg con 8 a 10 repeticiones.");
  assert.deepEqual([1, 2, 3, 4].map((n) => isRaisedSet(p, n)), [false, true, false, false]);
  // Le salió: pasa a dos, y después a las tres.
  assert.deepEqual([plan([day("2026-12-20", [10, 40], [10, 40], [10, 40]), day("2026-12-27", [10, 40], [8, 45], [10, 40])])].map((x) => [x.setsWith, x.from, x.to])[0], [2, 40, 45]);
  assert.equal(plan([day("2026-12-20", [10, 40], [8, 45], [10, 40]), day("2026-12-27", [10, 40], [9, 45], [8, 45])]).setsWith, 3);
  // No le salió: la repite, no suma otra.
  assert.equal(plan([day("2026-12-20", [10, 40], [10, 40], [10, 40]), day("2026-12-27", [10, 40], [4, 45], [10, 40])]).setsWith, 1);
});

test("no propone de más", () => {
  assert.equal(plan([day("2026-12-27", [10, 40], [10, 40], [10, 40])]), null, "una sola vez no alcanza");
  assert.equal(plan([day("2026-12-20", [10, 40]), day("2026-12-27", [10, 40, "hard"])]), null, "la última fue dura");
  assert.equal(plan([day("2026-12-20", [5, 40]), day("2026-12-27", [6, 40])]), null, "todavía no llega");
  assert.equal(plan([day("2026-12-20", [10, 40]), day("2026-12-27", [10, 40])], { modality: "cardio" }), null);
  assert.equal(plan([], {}), null);
  const reps = plan([day("2026-12-10", [6, 40]), day("2026-12-20", [6, 40]), day("2026-12-27", [7, 40])]);
  assert.deepEqual([reps.kind, reps.to], ["reps", 8]);
  assert.deepEqual([plan([day("2026-12-20", [12, 0], [12, 0]), day("2026-12-27", [12, 0], [12, 0])], { name: "Dominadas", modality: "calisthenics" })].map((x) => [x.kind, x.to])[0], ["reps", 13]);
  for (const [w, e, j] of [[40, "machine", 5], [60, "barbell", 5], [20, "barbell", 2.5], [10, "dumbbell", 1], [20, "dumbbell", 2.5], [100, "barbell", 10]]) assert.equal(weightJump(w, e), j, `${w} ${e}`);
});

test("el aviso del celular usa las mismas reglas que la app", () => {
  assert.equal(readFileSync(new URL("../supabase/functions/_shared/progression.ts", import.meta.url), "utf8"), readFileSync(new URL("../src/lib/progression.ts", import.meta.url), "utf8"));
});

test("los avisos dicen la causa exacta", async () => {
  const { appleProblem, testPushMessage } = await import("../src/lib/push.ts");
  const ua = (v) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${v} like Mac OS X) AppleWebKit/605.1.15`;
  assert.match(appleProblem(ua("18_6"), false), /en el navegador/);
  assert.match(appleProblem(ua("18_6"), true), /desde el ícono, pero/);
  assert.match(appleProblem(ua("16_3"), false), /iOS 16\.3/);
  assert.match(appleProblem(ua("16_4"), false), /en el navegador/);
  assert.match(appleProblem(ua("15_8"), true), /16\.4 o más nuevo/);
  assert.match(testPushMessage({ devices: 0, sent: 0, failed: [] }), /no quedó registrado/);
  assert.match(testPushMessage({ devices: 2, sent: 1, failed: [410] }), /^Enviado/);
  assert.match(testPushMessage({ devices: 1, sent: 0, failed: [410] }), /venció/);
  assert.match(testPushMessage({ devices: 1, sent: 0, failed: [403] }), /error 403/);
});

test("la cuenta de pruebas arma 100 días creíbles y con propuestas de cada tipo", async () => {
  const { buildHistory } = await import("../src/lib/test-account.ts");
  const { progressionFor } = await import("../src/lib/progression.ts");
  const row = (default_sets, default_reps, default_weight_kg) => ({ default_sets, default_reps, default_weight_kg });
  const catalog = new Map(Object.entries({ "Press banca": row(4, 8, 42.5), "Press inclinado con mancuernas": row(4, 10, 16), "Press militar": row(3, 10, 12), "Elevaciones laterales": row(3, 12, 6), "Tríceps en polea": row(3, 12, 20) }));
  const days = buildHistory("2026-12-31", catalog);
  assert.ok(days.length > 75 && days.length < 90, String(days.length));
  assert.equal(new Set(days.map((d) => d.date)).size, days.length);
  assert.ok(days.every((d) => d.date >= "2026-09-22" && d.date < "2026-12-31"));
  for (const title of ["Pecho, hombro y tríceps", "Calistenia", "Correr", "Bicicleta fija", "Piernas"]) assert.ok(days.some((d) => d.title === title), title);
  for (const s of days.flatMap((d) => d.exercises).flatMap((e) => e.sets)) assert.ok(Number.isInteger(s.reps) && s.reps > 0 && s.weight_kg >= 0);
  const propose = (name, sets, reps, equipment, modality) => progressionFor({ exerciseId: name, name, equipment, modality, sets, reps,
    days: days.flatMap((d) => d.exercises.filter((e) => e.name === name).map((e) => ({ date: d.date, sets: e.sets.map((s) => ({ reps: s.reps, weightKg: s.weight_kg, feel: s.feel })) }))) });
  const banca = propose("Press banca", 4, 8, "barbell");
  assert.deepEqual([banca.kind, banca.setsWith, banca.from, banca.to], ["weight", 1, 42.5, 47.5]);
  assert.deepEqual([propose("Press inclinado con mancuernas", 4, 10, "dumbbell").setsWith, propose("Press inclinado con mancuernas", 4, 10, "dumbbell").to], [2, 17]);
  assert.equal(propose("Press militar", 3, 10, "free_weight").kind, "reps");
  assert.equal(propose("Elevaciones laterales", 3, 12, "dumbbell"), null);
  assert.equal(propose("Flexiones de brazos", 3, 10, "bodyweight", "calisthenics").to, 20);
});

test("el aviso diario arma la calistenia con los mismos ejercicios que la app", () => {
  const list = (file) => readFileSync(new URL(file, import.meta.url), "utf8").match(/CALISTHENICS = (\[[^\]]+\])/)[1];
  assert.equal(list("../src/lib/plan.ts"), list("../supabase/functions/push-worker/index.ts"));
});
