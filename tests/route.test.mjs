import "./alias.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { addFix, averageSpeed, newRide, pace, pause, resume, rideSeconds, segments, currentSpeed } = await import("../src/lib/route.ts");
// Metros a grados, desde el Obelisco.
const at = (x, y, second, accuracy = 6) => ({ latitude: -34.6037 + y / 111195, longitude: -58.3816 + x / (111195 * Math.cos(34.6037 * Math.PI / 180)), timestamp: second * 1000, accuracy });
let seed = 7;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const normal = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
/** El error del GPS real se mueve de a poco: no salta de un lado al otro cada segundo. */
function noisy(meters) { let x = normal() * meters, y = normal() * meters; return () => { x = x * 0.97 + normal() * meters * 0.243; y = y * 0.97 + normal() * meters * 0.243; return [x, y]; }; }

test("5 km corriendo con error de GPS: distancia, tiempo y velocidad media", () => {
  for (const error of [0, 3, 5]) {
    let ride = newRide("run", "app", 0); const wobble = noisy(error);
    for (let s = 0; s <= 1800; s++) { // Manzanas de 100 m a 10 km/h
      const m = s * 5000 / 1800, block = Math.floor(m / 100), rest = m % 100, [ex, ey] = error ? wobble() : [0, 0];
      const x = Math.floor((block + 1) / 2) * 100 + (block % 2 ? 0 : rest), y = Math.floor(block / 2) * 100 + (block % 2 ? rest : 0);
      ride = addFix(ride, at(x + ex, y + ey, s, 6));
    }
    assert.ok(Math.abs(ride.km - 5) < 0.2, `con ${error} m de error midió ${ride.km.toFixed(3)} km`);
    const seconds = rideSeconds(ride, 1800000);
    assert.equal(seconds, 1800);
    assert.ok(Math.abs(averageSpeed(ride.km, seconds) - 10) < 0.4);
  }
});

test("20 km en bici a 25 km/h", () => {
  let ride = newRide("bike", "app", 0); const wobble = noisy(4);
  for (let s = 0; s <= 2880; s++) { const [ex, ey] = wobble(); ride = addFix(ride, at(s * 25 / 3.6 + ex, ey, s, 8)); }
  assert.ok(Math.abs(ride.km - 20) < 0.4, `midió ${ride.km}`);
  assert.ok(ride.points.length <= 2000);
  assert.ok(Math.abs(currentSpeed(ride, 2880000) - 25) < 4);
});

test("parado diez minutos en un semáforo casi no suma", () => {
  let ride = newRide("run", "app", 0); const wobble = noisy(3);
  for (let s = 0; s <= 600; s++) { const [ex, ey] = wobble(); ride = addFix(ride, at(ex, ey, s, 10)); }
  assert.ok(ride.km < 0.08, `sumó ${ride.km}`);
});

test("ignora lecturas malas y saltos imposibles, y se recupera", () => {
  let ride = newRide("run", "app", 0);
  for (let s = 0; s <= 60; s++) ride = addFix(ride, at(s * 3, 0, s));
  const before = ride.km;
  assert.equal(addFix(ride, at(500, 0, 61, 80)), ride);
  ride = addFix(ride, at(5000, 0, 61));
  assert.equal(ride.km, before);
  for (let s = 62; s <= 120; s++) ride = addFix(ride, at(s * 3, 0, s));
  assert.ok(Math.abs(ride.km - 0.36) < 0.02, `midió ${ride.km}`);
  // La primera lectura estaba mal: se corrige sin sumar el salto.
  let wrong = addFix(newRide("run", "app", 0), at(3000, 0, 0));
  for (let s = 1; s <= 60; s++) wrong = addFix(wrong, at(s * 3, 0, s));
  assert.ok(wrong.km < 0.19, `sumó ${wrong.km}`);
});

test("la pausa no suma tiempo ni distancia y corta el dibujo", () => {
  let ride = newRide("bike", "app", 0);
  for (let s = 0; s <= 100; s++) ride = addFix(ride, at(s * 5, 0, s));
  ride = pause(ride, 100000);
  assert.equal(addFix(ride, at(900, 0, 200)), ride);
  ride = resume(ride, 400000);
  for (let s = 400; s <= 500; s++) ride = addFix(ride, at(900 + (s - 400) * 5, 0, s));
  assert.equal(rideSeconds(ride, 500000), 200);
  assert.ok(Math.abs(ride.km - 1) < 0.03, `midió ${ride.km}`);
  assert.equal(segments(ride.points).length, 2);
});

test("ritmo y velocidad media", () => {
  assert.equal(pace(5, 1650), "5:30");
  assert.equal(averageSpeed(20, 3600), 20);
  assert.equal(averageSpeed(0.01, 60), null);
});
