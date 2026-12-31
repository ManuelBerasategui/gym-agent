import { execFileSync } from "node:child_process";
import "./alias.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const { restRequest } = await import("../src/lib/workout-parse.ts");
const { currentSessionExercise } = await import("../src/lib/adaptive.ts");
const { answerDayLog, dayLog } = await import("../src/lib/day-log.ts");
const { isRaisedSet, pickForDay, progressionFor, weightJump } = await import("../src/lib/progression.ts");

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

test("propone subir tras varias sesiones firmes, en una sola serie", () => {
  const firm = (date, w = 40) => day(date, [12, w], [11, w], [10, w]);
  // La regla que pidió el dueño: 10 a 12 repeticiones con el mismo peso, 3 o 4 sesiones.
  assert.equal(plan([firm("2026-12-13"), firm("2026-12-20")]), null, "dos sesiones no alcanzan");
  const p = plan([firm("2026-12-13"), firm("2026-12-20"), firm("2026-12-27")]);
  assert.deepEqual([p.kind, p.setsWith, p.ofSets, p.from, p.to], ["weight", 1, 3, 40, 42.5]);
  assert.equal(p.message, "En Remo sentado, hacé una de las 3 series con 42,5 kg: 2,5 más de lo que venís haciendo.");
  assert.equal(p.reason, "Llevás 3 sesiones seguidas con 40 kg, con 10 a 12 repeticiones.");
  assert.deepEqual([1, 2, 3, 4].map((n) => isRaisedSet(p, n)), [false, true, false, false]);
  // Buscando 12 y haciendo 10 a 12, hace falta una más.
  const four = ["2026-12-06", "2026-12-13", "2026-12-20", "2026-12-27"].map((d) => firm(d));
  assert.equal(plan(four.slice(1), { reps: 12 }), null);
  assert.equal(plan(four, { reps: 12 }).to, 42.5);
  // Le salió: sigue la misma subida, primero dos y después las tres. No es una novedad.
  const second = plan([firm("2026-12-20"), day("2026-12-27", [10, 40], [8, 42.5], [10, 40])]);
  assert.deepEqual([second.setsWith, second.to, second.step], [2, 42.5, true]);
  assert.equal(plan([firm("2026-12-20"), day("2026-12-27", [10, 40], [9, 42.5], [8, 42.5])]).setsWith, 3);
  assert.equal(plan([firm("2026-12-20"), day("2026-12-27", [10, 40], [4, 42.5], [10, 40])]), null, "no le salió: no insiste");
});

test("no propone de más", () => {
  const same = (reps, feel) => ["2026-12-06", "2026-12-13", "2026-12-20", "2026-12-27"].map((d) => day(d, [reps, 40, d === "2026-12-27" ? feel : undefined]));
  assert.equal(plan(same(10, "hard")), null, "la última fue dura");
  assert.equal(plan([day("2026-12-13", [5, 40]), day("2026-12-20", [5, 40]), day("2026-12-27", [6, 40])]), null, "todavía viene mejorando");
  assert.deepEqual([plan(same(6))].map((x) => [x.kind, x.to])[0], ["reps", 7], "trabado: primero las repeticiones");
  assert.equal(plan([], {}), null);
  for (const [w, e, j] of [[40, "machine", 2.5], [60, "barbell", 5], [20, "barbell", 2.5], [10, "dumbbell", 1], [20, "dumbbell", 2], [100, "barbell", 10]]) assert.equal(weightJump(w, e), j, `${w} ${e}`);
});

test("calistenia: tres sesiones cumplidas, y de a una serie", () => {
  const dates = ["2026-12-13", "2026-12-20", "2026-12-27"], body = (...last) => plan([...dates.slice(0, 2).map((d) => day(d, [12, 0], [12, 0], [12, 0])), day(dates[2], ...last.map((r) => [r, 0]))], { name: "Dominadas", modality: "calisthenics" });
  assert.deepEqual([body(12, 12, 12)].map((x) => [x.kind, x.to, x.setsWith])[0], ["reps", 13, 1]);
  assert.deepEqual([body(12, 13, 12)].map((x) => [x.to, x.setsWith])[0], [13, 2]);
  assert.deepEqual([body(13, 13, 13)].map((x) => [x.to, x.setsWith])[0], [14, 1]);
  assert.equal(body(12, 12, 8), null);
});

test("cardio: contra el promedio de las últimas cinco, sin pedir más kilómetros", () => {
  const ride = (km, mins) => progressionFor({ exerciseId: "b", name: "Bicicleta al aire libre", modality: "cardio", sets: 1, reps: 60, days: mins.map((m, i) => ({ date: `2026-12-${10 + i * 3}`, sets: [{ reps: m, weightKg: 0, seconds: m * 60, km }] })) });
  assert.equal(ride(60, [195, 195, 195, 195]), null, "con cuatro no alcanza");
  const p = ride(60, [200, 190, 195, 198, 192]);
  assert.equal(p.message, "En la bici, tratá de hacer 60 km en 3 horas y 9 minutos: 6 minutos menos que tu promedio.");
  assert.equal(p.reason, "En tus últimas 5 sesiones, 60 km te llevaron unos 3 horas y 15 minutos.");
  assert.match(ride(null, [30, 30, 30, 30, 30]).message, /llegá a 32 minutos, al mismo ritmo/);
});

test("como mucho dos por día, espaciadas y sin insistir", () => {
  const c = (id, waited = 0, step) => ({ exerciseId: id, waited, step }), ids = (list, shown, date) => pickForDay(list, shown, date).map((p) => p.exerciseId);
  assert.deepEqual(ids([c("a"), c("b", 1), c("c", 3), c("d", 9, true)], {}, "2026-12-20"), ["c", "b"], "los que más esperaron; lo empezado va aparte");
  assert.deepEqual(ids([c("a"), c("b")], { a: "2026-12-20" }, "2026-12-20"), ["a"], "durante el día no cambian");
  assert.deepEqual(ids([c("b")], { a: "2026-12-20" }, "2026-12-21"), [], "días de silencio");
  assert.deepEqual(ids([c("b", 9)], { a: "2026-12-20" }, "2026-12-21"), [], "nunca dos días seguidos");
  assert.deepEqual(ids([c("b", 1)], { a: "2026-12-20" }, "2026-12-22"), []);
  assert.deepEqual(ids([c("b", 2)], { a: "2026-12-20" }, "2026-12-22"), ["b"]);
  assert.deepEqual(ids([c("a", 5)], { a: "2026-12-20" }, "2026-12-27"), [], "no repite lo mismo antes de dos semanas");
  assert.deepEqual(ids([c("a", 5)], { a: "2026-12-20" }, "2027-01-03"), ["a"]);
});

test("en 40 días recomienda pocas veces", () => {
  const out = execFileSync(process.execPath, ["scripts/simular-progresion.mjs"], { cwd: new URL("..", import.meta.url), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const s = JSON.parse(out.match(/\{"days".*\}/)[0]);
  assert.equal(s.days, 40); assert.ok(s.max <= 2); assert.ok(s.withTips >= 6 && s.withTips <= 16, String(s.withTips));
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
    days: days.flatMap((d) => d.exercises.filter((e) => e.name === name).map((e) => ({ date: d.date, sets: e.sets.map((s) => ({ reps: s.reps, weightKg: s.weight_kg, feel: s.feel, seconds: s.duration_seconds, km: s.distance_km })) }))) });
  const banca = propose("Press banca", 4, 8, "barbell");
  assert.deepEqual([banca.kind, banca.setsWith, banca.from, banca.to], ["weight", 1, 42.5, 45]);
  const tried = propose("Press inclinado con mancuernas", 4, 10, "dumbbell");
  assert.deepEqual([tried.setsWith, tried.to, tried.step], [2, 17, true]);
  assert.match(propose("Correr", 1, 20, "bodyweight", "cardio").message, /^Corriendo, tratá de hacer/);
  assert.equal(propose("Press militar", 3, 10, "free_weight"), null);
  assert.equal(propose("Elevaciones laterales", 3, 12, "dumbbell"), null);
  assert.equal(propose("Flexiones de brazos", 3, 10, "bodyweight", "calisthenics").to, 20);
});

test("el aviso diario arma la calistenia con los mismos ejercicios que la app", () => {
  const list = (file) => readFileSync(new URL(file, import.meta.url), "utf8").match(/CALISTHENICS = (\[[^\]]+\])/)[1];
  assert.equal(list("../src/lib/plan.ts"), list("../supabase/functions/push-worker/index.ts"));
});
