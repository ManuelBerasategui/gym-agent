// Simula 40 días de entrenamiento con el MISMO código que usa la app, para ver cuándo recomienda y por qué.
// node scripts/simular-progresion.mjs [salida.json]
import { writeFileSync } from "node:fs";
import { isRaisedSet, pickForDay, progressionFor, weightJump, workingWeight } from "../src/lib/progression.ts";

// [nombre, equipo, series, repes buscadas, peso inicial, repes que puede hacer el día 1 con ese peso, cuánto mejora por sesión]
const PLAN = [
  ["Correr", [["Correr", "cardio", 1, 30, 5, 31, .35]]],
  ["Pecho, hombro y tríceps", [["Press banca", "barbell", 4, 10, 50, 10.6, .45], ["Press militar", "dumbbell", 3, 10, 14, 9.2, .4], ["Tríceps en polea", "cable", 3, 12, 25, 12.4, .4]]],
  ["Espalda y bíceps", [["Jalón al pecho", "machine", 4, 10, 45, 10.4, .45], ["Remo sentado", "machine", 3, 10, 40, 9, .45], ["Curl de bíceps", "dumbbell", 3, 12, 10, 11, .35]]],
  ["Calistenia", [["Flexiones de brazos", "body", 3, 12, 0, 13.4, .3], ["Dominadas", "body", 3, 6, 0, 6.6, .25], ["Plancha", "body", 3, 40, 0, 43, 1.2]]],
  ["Piernas", [["Sentadilla", "barbell", 4, 8, 70, 8.7, .4], ["Prensa", "machine", 3, 12, 120, 12.2, .4], ["Curl femoral", "machine", 3, 12, 30, 9.6, .3]]],
  ["Bicicleta", [["Bicicleta al aire libre", "cardio", 1, 120, 40, 128, .8]]],
];
const START = "2027-01-04"; // lunes
const add = (date, n) => new Date(Date.parse(date) + n * 864e5).toISOString().slice(0, 10);
const HARD = { 17: "Sentadilla" }, REFUSE = { 30: true }, MISSED = [22];
const history = new Map(), able = new Map(), shown = {}, rows = [];

let training = 0;
for (let n = 0; training < 40; n++) {
  const date = add(START, n), wd = n % 7;
  if (wd > 5 || MISSED.includes(n)) continue;
  training++;
  const [title, list] = PLAN[wd];
  const found = list.flatMap(([name, equipment, sets, reps]) => {
    const p = progressionFor({ exerciseId: name, name, equipment, modality: equipment === "cardio" ? "cardio" : equipment === "body" ? "calisthenics" : "weights", sets, reps, days: history.get(name) ?? [] });
    return p ? [p] : [];
  });
  const tips = pickForDay(found, shown, date), steps = found.filter((p) => p.step);
  for (const p of tips) shown[p.exerciseId] = date;
  const refused = tips.length > 0 && Boolean(REFUSE[training]);
  const doing = [...steps, ...(refused ? [] : tips)];
  const exercises = list.map(([name, equipment, sets, goal, start, first, gain]) => {
    const past = history.get(name) ?? [], tip = doing.find((p) => p.exerciseId === name), hard = HARD[training] === name;
    const base = workingWeight(past) ?? start, cap = able.get(name) ?? { reps: first, at: start };
    let done;
    if (equipment === "cardio") {
      const wobble = [0, 1, -1, .5, 0][past.length % 5], min = tip ? tip.to : Math.round(cap.reps + wobble);
      done = [{ reps: min, weightKg: 0, seconds: min * 60, km: start }];
      able.set(name, { reps: cap.reps - gain, at: start });
    } else {
      const from = tip?.step ? tip.from : base;
      done = Array.from({ length: sets }, (_, i) => {
        const up = tip && isRaisedSet(tip, i + 1), w = up && tip.kind === "weight" ? tip.to : from;
        // Con más peso salen menos repeticiones (fórmula de Epley, 1 repetición cada 1/30 del peso máximo).
        const can = w ? (cap.at * (1 + cap.reps / 30) / w - 1) * 30 : cap.reps;
        const top = up && tip.kind === "reps" ? tip.to : goal + (w ? 1 : 0);
        return { reps: Math.max(1, Math.min(top, Math.floor(can - i * .35 - (hard ? 2 : 0)))), weightKg: w, feel: hard && i === sets - 1 ? "hard" : "ok" };
      });
      able.set(name, { reps: cap.reps + gain, at: cap.at });
    }
    history.set(name, [...past, { date, sets: done }]);
    return { name, equipment, goal, sets: done, tip: tip ? { message: tip.message, step: Boolean(tip.step) } : null, hard };
  });
  rows.push({ day: training, date, title, exercises, tips: tips.map((p) => ({ name: p.name, message: p.message, reason: p.reason })), steps: steps.map((p) => ({ name: p.name, message: p.message, reason: p.reason })), refused });
}
const withTips = rows.filter((r) => r.tips.length), out = { rows, summary: { days: rows.length, withTips: withTips.length, tips: rows.reduce((n, r) => n + r.tips.length, 0), max: Math.max(...rows.map((r) => r.tips.length)) } };
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(out));
else for (const r of rows) console.log(`Día ${r.day} ${r.title}: ${r.exercises.map((e) => `${e.name} ${e.sets.map((s) => e.equipment === "cardio" ? `${s.km}km/${s.reps}'` : `${s.reps}x${s.weightKg}`).join(" ")}`).join(" | ")}${r.tips.map((t) => `\n   >> ${t.message} [${t.reason}]`).join("")}${r.steps.map((t) => `\n   .. ${t.message}`).join("")}${r.refused ? "  (dijo ahora no)" : ""}`);
console.log(JSON.stringify(out.summary), weightJump(50, "barbell"));
