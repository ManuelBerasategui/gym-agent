// node scripts/food/build.mjs → escribe src/lib/food-data.ts con los valores del USDA. No editar ese archivo a mano.
import fs from "node:fs";
import { LABELS, RECIPES, SIMPLE } from "./foods.mjs";
const usda = JSON.parse(fs.readFileSync(new URL("usda.json", import.meta.url)));
const get = (id) => usda[id] ?? (() => { throw new Error(`Falta ${id} en usda.json`); })();
const r = (n) => Math.round(n * 100) / 100;
const rows = SIMPLE.map(([name, unit, grams, id, alias, near]) => ({ name, unit, grams, per100: get(id).per100, usda: get(id).d, code: get(id).code, ...(near ? { near: true } : {}), alias: alias.split("|") }));
for (const [name, unit, grams, alias, parts] of RECIPES) {
  const raw = parts.reduce((n, p) => n + p[2], 0);
  if (Math.abs(raw - grams) > 1) throw new Error(`${name}: los ingredientes suman ${raw} g y la porción es ${grams} g`);
  rows.push({ name, unit, grams, per100: [0, 1, 2, 3].map((k) => r(parts.reduce((n, p) => n + get(p[1]).per100[k] * p[2], 0) / raw)), recipe: parts.map(([label, , g]) => `${label} ${g} g`), alias: alias.split("|") });
}
for (const [name, unit, grams, pack, label, portion, values, alias] of LABELS) rows.push({ name, unit, grams, pack, per100: values.map((v) => r(v * 100 / portion)), label, alias: alias.split("|") });
const seen = new Map();
for (const row of rows) for (const a of row.alias) { if (seen.has(a)) throw new Error(`Alias repetido: ${a} (${seen.get(a)} y ${row.name})`); seen.set(a, row.name); }
fs.writeFileSync(new URL("../../src/lib/food-data.ts", import.meta.url), `// GENERADO por scripts/food/build.mjs. No editar a mano: los valores salen del USDA (FoodData Central, FNDDS 2021-2023, dominio público) o de la etiqueta del envase.
export type FoodRow = {
  name: string; unit: string; /** Gramos de una unidad. */ grams: number;
  /** Por 100 g: kcal, proteínas, carbohidratos y grasas. */ per100: number[];
  /** Nombre del alimento en la tabla del USDA. */ usda?: string; code?: string | number; /** Es el equivalente más parecido, no el mismo corte o preparación. */ near?: boolean;
  /** Plato calculado sumando sus ingredientes. */ recipe?: string[];
  /** Envasado: producto de cuya etiqueta salen los valores, y cuánto trae el paquete. */ label?: string; pack?: number; alias: string[];
};
export const FOOD_ROWS: FoodRow[] = [
${rows.map((x) => `  ${JSON.stringify(x)},`).join("\n")}
];
`);
console.log(rows.length, "comidas,", seen.size, "nombres");
