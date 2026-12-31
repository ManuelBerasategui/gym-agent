import "./alias.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const { estimateMeal, withGrams, withoutItem } = await import("../src/lib/food.ts");
const { FOOD_ROWS } = await import("../src/lib/food-data.ts");
const usda = JSON.parse(fs.readFileSync(new URL("../scripts/food/usda.json", import.meta.url)));
const read = (text) => { const d = estimateMeal(text); return { list: d.items.map((i) => `${i.name} ${i.grams}`), kcal: d.nutrients.caloriesKcal, unknown: d.unknown, d }; };

test("cada valor sale del USDA o de una receta con ingredientes a la vista", () => {
  const official = new Map(Object.values(usda).map((x) => [x.d, x.per100]));
  for (const r of FOOD_ROWS) {
    if (r.label) continue; // Lo controla la prueba de la etiqueta.
    if (r.recipe) { assert.ok(r.recipe.length > 1, r.name); continue; }
    assert.deepEqual(r.per100, official.get(r.usda), r.name);
  }
});

test("las calorías cierran con proteínas, carbohidratos y grasas", () => {
  for (const r of FOOD_ROWS) {
    if (["Cerveza", "Vino"].includes(r.name)) continue; // El alcohol también suma calorías.
    const [kcal, p, c, f] = r.per100, sum = 4 * p + 4 * c + 9 * f;
    assert.ok(Math.abs(sum - kcal) <= Math.max(15, kcal * 0.13), `${r.name}: ${kcal} y ${sum}`);
  }
});

test("lee comidas como se dicen", () => {
  const cases = [
    ["milanesa con puré", ["Milanesa de carne 150", "Puré de papas 200"]],
    ["dos empanadas de carne y una ensalada mixta", ["Empanada de carne 180", "Ensalada con aceite 180"]],
    ["200 gramos de pechuga de pollo con 150 g de arroz", ["Pechuga de pollo 200", "Arroz blanco 150"]],
    ["200g de pollo", ["Pechuga de pollo 200"]],
    ["media pizza", ["Pizza de muzzarella 476"]],
    ["café con leche con 3 medialunas", ["Café con leche 250", "Medialuna 126"]],
    ["2 huevos revueltos con palta", ["Huevo revuelto u omelette 110", "Palta 150"]],
    ["40 gramos de avena con leche descremada y banana", ["Avena cruda 40", "Leche descremada 200", "Banana 126"]],
    ["fideos con tuco", ["Pasta con salsa 300"]],
    ["pizza napolitana", ["Pizza de muzzarella 119"]],
    ["milanesa napolitana con papas fritas", ["Milanesa napolitana 235", "Papas fritas 150"]],
    ["una cucharada de aceite", ["Aceite 14"]],
    ["dos cucharadas de avena", ["Avena cruda 30"]],
    ["250 ml de leche", ["Leche entera 250"]],
    ["medio kilo de helado", ["Helado 500"]],
    ["batata al horno con salmón", ["Batata al horno 150", "Salmón 140"]],
    ["merluza con locro", ["Merluza o pescado blanco 180", "Locro 350"]],
    ["un scoop de proteína con agua", ["Proteína en polvo 31"]],
    ["1,5 porciones de tarta", ["Tarta de verdura 255"]],
  ];
  const wrong = [];
  for (const [text, list] of cases) { let got; try { got = read(text).list; } catch (e) { got = [e.message]; } if (JSON.stringify(got) !== JSON.stringify(list)) wrong.push(`${text} → ${got.join(" + ")}`); }
  assert.deepEqual(wrong, []);
});

test("lo que no conoce lo dice y no lo suma", () => {
  assert.deepEqual(read("arroz con kimchi").unknown, ["kimchi"]);
  assert.throws(() => estimateMeal("xyz"));
});

test("cambiar los gramos recalcula por regla de tres", () => {
  const { d } = read("200 g de arroz y un huevo"), rice = d.items[0];
  assert.equal(rice.caloriesKcal, 258);
  const half = withGrams(d, rice.id, 100);
  assert.equal(half.items[0].caloriesKcal, 129);
  assert.equal(half.nutrients.caloriesKcal, 129 + d.items[1].caloriesKcal);
  assert.equal(withoutItem(d, rice.id).items.length, 1);
});

test("el coach responde calorías con la tabla y deja pasar lo demás", async () => {
  const { foodFactTurn } = await import("../src/lib/food-chat.ts");
  assert.match(foodFactTurn("¿Cuántas calorías tiene una milanesa con puré?"), /^Milanesa de carne \(150 g\) y Puré de papas \(200 g\): unas 687 kcal/);
  assert.match(foodFactTurn("cuanta proteína tienen 200 gramos de pollo"), /^Pechuga de pollo \(200 g\).* 59 g de proteína/);
  assert.match(foodFactTurn("cuántas calorías tiene la proteína en polvo"), /^Proteína en polvo/);
  for (const t of ["cuánta proteína tengo que comer por día", "cuántas calorías quemé corriendo", "hice 3 series de pecho", "cuántas calorías tiene el kimchi", "Banco plano 40 kg 10 repeticiones", "cuanta proteina necesito si como pollo"]) assert.equal(foodFactTurn(t), null, t);
});

test("galletitas de paquete: usa la etiqueta y respeta el peso", async () => {
  const { mealFromLabel } = await import("../src/lib/food.ts");
  for (const [text, grams] of [["9 de oro", 5], ["6 galletitas 9 de oro", 30], ["200 g de galletitas 9 de oro", 200], ["bizcochitos de grasa 200 g", 200], ["nueve de oro 200 gramos", 200], ["un paquete de 9 de oro", 210], ["medio paquete de bizcochitos de grasa", 105]]) {
    const { d, list } = read(text);
    assert.deepEqual(list, [`Bizcochitos de grasa ${grams}`], text);
    assert.equal(d.items[0].label, "9 de Oro Clásicos");
  }
  const { nutrients } = read("200 g de 9 de oro").d;
  assert.deepEqual(nutrients, { caloriesKcal: 960, proteinG: 20, carbohydratesG: 120, fatG: 46.7 });
  assert.deepEqual(read("milanesa 200 g con puré").list, ["Milanesa de carne 200", "Puré de papas 200"]);
  assert.deepEqual(read("pollo 200 g de arroz").list, ["Pechuga de pollo 180", "Arroz blanco 200"]);
  assert.deepEqual(read("un paquete de galletitas").unknown, ["cuánto trae el paquete"]);
  const label = { name: "9 de Oro", portion: 30, caloriesKcal: 144, proteinG: 3, carbohydratesG: 18, fatG: 7, eaten: 60 };
  assert.deepEqual(mealFromLabel(label).nutrients, { caloriesKcal: 288, proteinG: 6, carbohydratesG: 36, fatG: 14 });
  for (const bad of [{ name: " " }, { portion: NaN }, { caloriesKcal: NaN }, { carbohydratesG: 60 }, { eaten: 0 }]) assert.throws(() => mealFromLabel({ ...label, ...bad }));
});
