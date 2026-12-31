// Frases y situaciones reales de la prueba en el gimnasio.
import test from "node:test";
import assert from "node:assert/strict";
import "./alias.mjs";

const { asksForTimer, finishIntent, isLastExercise, isQuestion, isUndo, mentionsPain, parseSpokenSet } = await import("../src/lib/workout-parse.ts");
const { countedExercises, currentSessionExercise, fixDictation, shouldAskWarmup, isOpenSession } = await import("../src/lib/adaptive.ts");
const { parseWhen } = await import("../src/lib/booking-chat.ts");
const { bookClass, cancelClass, classesOn, myClasses } = await import("../src/lib/classes.ts");
const { memberAlert } = await import("../src/lib/member-alerts.ts");
const { discountIn, offerText, outcome, recentlyContacted } = await import("../src/lib/offers.ts");
const { INVERTED, NEUTRAL, readGrip } = await import("../src/lib/grip.ts");
const { exerciseVideo } = await import("../src/lib/exercise-videos.ts");

const today = "2026-12-30"; // miércoles
const row = (id, targetSets, done, extra = {}) => ({ id, position: +id, targetSets, targetReps: 8, targetWeightKg: 40, warmupChecked: false, exercise: { id, name: id, muscleGroup: "Pecho" }, sets: Array.from({ length: done }, (_, i) => ({ id: `${id}${i}`, reps: 8, weightKg: 40 })), ...extra });

test("entiende las frases que fallaron en el gimnasio", () => {
  const set = parseSpokenSet("Hice una serie de Fondos en paralelas, 8 repeticiones");
  assert.equal(set.reps.at?.(0) ?? set.reps, 8);
  assert.match(fixDictation("resiste la primera serie"), /hice la primera serie/);
  assert.ok(finishIntent("Termine por hoy"));
  assert.ok(isLastExercise("este es el último"));
  assert.ok(isUndo("deshacer"));
  assert.ok(isQuestion("¿cuánto es 2 más 2?"));
});

test("una rutina en armado no se cierra sola ni muestra un total", () => {
  const session = { title: "Armando mi rutina", exercises: [row("1", 0, 3)] };
  assert.ok(isOpenSession(session));
  assert.equal(currentSessionExercise(session)?.id, "1");
});

test("los ejercicios salteados sin series no cuentan en el total", () => {
  assert.equal(countedExercises({ title: "Pecho", exercises: [row("1", 3, 3), row("2", 3, 0, { stoppedEarly: true }), row("3", 3, 0)] }).length, 2);
});

test("la entrada en calor se pregunta antes de la primera serie del día, y una sola vez", () => {
  const ask = (...exercises) => shouldAskWarmup({ title: "Pecho", exercises }, exercises.at(-1));
  assert.equal(ask(row("1", 3, 0)), true);
  assert.equal(ask(row("1", 3, 1)), false);
  assert.equal(ask(row("1", 3, 3), row("2", 3, 0)), false);
  assert.equal(ask(row("1", 3, 0, { warmupChecked: true })), false);
  assert.equal(ask(row("1", 1, 0, { exercise: { id: "1", name: "Cinta", modality: "cardio" } })), false);
});

test("entiende día y hora para reservar", () => {
  const at = (text) => { const w = parseWhen(text, today); return [w.date, w.minutes, w.explicit]; };
  assert.deepEqual(at("quiero ir mañana a las 3 de la tarde"), ["2026-12-31", 900, true]);
  assert.deepEqual(at("mañana a las 8 de la mañana"), ["2026-12-31", 480, true]);
  assert.deepEqual(at("a las 8 de la mañana"), [null, 480, true]);
  assert.deepEqual(at("el viernes a las 18"), ["2027-01-01", 1080, true]);
  assert.deepEqual(at("pasado mañana tres y media de la tarde"), ["2027-01-01", 930, true]);
  assert.deepEqual(at("a las 7"), [null, 420, false]);
  assert.equal(parseWhen("quiero ir mañana", today).minutes, null);
});

test("avisa al profe por la razón correcta", () => {
  const member = { userId: "1", name: "Ana Paz", photo: null, shares: true, joinedAt: "2026-01-01T12:00:00Z", lastVisit: "2026-12-29", visits30: 8, visitsPrev30: 8, nextVisit: null, stalled: [], improving: 2, following: false, lastMessageAt: null };
  const kind = (patch) => memberAlert({ ...member, ...patch }, today, 10, "Training Center").kind;
  assert.equal(kind({}), "ok");
  assert.equal(kind({ lastVisit: "2026-12-20" }), "absent");
  assert.equal(kind({ lastVisit: "2026-12-20", nextVisit: "2026-12-31T18:00:00Z" }), "ok");
  assert.equal(kind({ stalled: ["Press banca"], improving: 0 }), "stalled");
  assert.equal(kind({ visits30: 3 }), "dropping");
  assert.match(memberAlert({ ...member, lastVisit: "2026-12-18" }, today, 10, "Training Center").reason, /12 días/);
});

test("ofertas: el texto, a quién no insistirle y quién volvió", () => {
  const m = (patch) => ({ userId: "1", name: "Juan Pérez", photo: null, shares: true, joinedAt: "2026-01-01T12:00:00Z", lastVisit: "2026-10-29", visits30: 0, visitsPrev30: 0, nextVisit: null, stalled: [], improving: 0, following: false, lastMessageAt: null, ...patch });
  assert.match(memberAlert(m({}), today, 10, "Training Center").reason, /No viene hace 2 meses/);
  const body = offerText("Juan Pérez", "Training Center", 20, 15, "2026-12-30");
  assert.equal(body, "Juan, te extrañamos en Training Center. Si volvés antes del 14/1, tenés 20% de descuento en la próxima cuota. Mostrá este mensaje en recepción.");
  assert.ok(offerText("N".repeat(40), "G".repeat(80), 50, 30, today).length <= 300, "entra en el mensaje");
  assert.equal(discountIn(body), 20); assert.equal(discountIn("Hola, ¿venís?"), null);
  const now = Date.parse("2026-12-30T12:00:00Z");
  assert.deepEqual([null, "2026-12-20T12:00:00Z", "2026-11-01T12:00:00Z"].map((lastMessageAt) => recentlyContacted(m({ lastMessageAt }), now)), [false, true, false]);
  const got = (patch, read = false, t = "2026-12-30", on = "2026-12-20") => outcome({ sentAt: "", read }, m(patch), on, t).label;
  assert.equal(got({}), "Sin leer"); assert.equal(got({}, true), "Lo leyó");
  assert.equal(got({ lastVisit: "2026-12-20" }), "Sin leer", "el mismo día no cuenta como vuelta");
  assert.equal(got({ lastVisit: "2026-12-22" }), "Volvió"); assert.equal(got({ nextVisit: "2026-12-31T12:00:00Z" }), "Reservó");
  assert.equal(got({}, true, "2027-01-30"), "No volvió");
});

test("cada video apunta a un ejercicio", () => {
  assert.equal(exerciseVideo("Elevaciones laterales"), "OuG1smZTsQQ");
  assert.equal(exerciseVideo("Ejercicio inventado"), null);
});

test("distingue dolor de su negación", () => {
  for (const text of ["me duele el hombro", "no puedo me duele la rodilla", "tengo una lesion", "me dolio"]) assert.ok(mentionsPain(text), text);
  for (const text of ["no me duele", "no tengo ninguna lesion", "sin dolor", "hice 8 con 40"]) assert.ok(!mentionsPain(text), text);
});

test("una pregunta sobre el descanso no pone el reloj", () => {
  for (const text of ["poneme 2 minutos de descanso", "descanso 90 segundos", "¿me ponés 1 minuto de descanso?"]) assert.ok(asksForTimer(text), text);
  for (const text of ["¿estoy descansando poco si descanso 40 segundos en sentadilla?", "¿cuánto descanso entre series?"]) assert.ok(!asksForTimer(text), text);
});

test("reserva y cancela clases de muestra", () => {
  const now = new Date("2026-12-30T19:40:00-03:00"), list = classesOn("Lourdes", today, now);
  assert.deepEqual(list.map((c) => `${c.time} ${c.name}`), ["19:30 Musculacion Lourdes", "20:00 Funcional Lourdes", "20:00 Fit Boxing Lourdes", "20:15 Musculacion Lourdes"]);
  assert.equal(classesOn("Lourdes", "2027-01-03", now).length, 0); // domingo
  const [first, clash] = classesOn("Rioja", "2026-12-31", now).filter((c) => c.time === "20:00");
  assert.equal(bookClass(first.id, now).booked, first.booked + 1);
  assert.throws(() => bookClass(first.id, now), /Ya tenés/);
  assert.throws(() => bookClass(clash.id, now), /A esa hora ya tenés/);
  assert.throws(() => bookClass(classesOn("Rioja", "2027-02-10", now)[0].id, now), /30 días/);
  assert.deepEqual(myClasses(now).map((c) => c.id), [first.id]);
  cancelClass(first.id, now);
  assert.equal(myClasses(now).length, 0);
  assert.throws(() => cancelClass(first.id, now), /no se puede cancelar/);
});

test("ninguna clase supera su cupo", () => {
  const now = new Date("2026-12-30T06:00:00-03:00");
  for (const sede of ["Village", "Abasto", "Lourdes", "Rioja", "Black"]) for (const c of classesOn(sede, today, now)) assert.ok(c.booked >= 0 && c.booked <= c.capacity, c.id);
});

test("distingue el jalón cerrado con palmas hacia uno del de palmas enfrentadas", () => {
  const none = { pending: null, asking: null };
  const read = (text, state = none) => readGrip(text, state, null);
  assert.equal(read("ahora hago jalon al pecho agarre cerrado y al revés").text, `ahora hago ${INVERTED}`);
  assert.equal(read("hice 10 con 42,5 en jalón supino").text, `hice 10 con 42,5 en ${INVERTED}`);
  assert.equal(read("voy con jalón con agarre neutro cerrado").text, `voy con ${NEUTRAL}`);
  const asked = read("Ahora hago jalon al pecho agarre cerrado");
  assert.equal(asked.state.asking, "grip_confirm");
  assert.equal(read("Palmas hacia mí", asked.state).text, `ahora hago ${INVERTED}`);
  assert.equal(read("Enfrentadas", asked.state).text, `ahora hago ${NEUTRAL}`);
  for (const text of ["voy a hacer jalón al pecho", "jalón al pecho agarre ancho", "press banca agarre cerrado"]) assert.equal(read(text), null);
});
