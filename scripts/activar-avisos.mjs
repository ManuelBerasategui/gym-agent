// Genera las claves de los avisos y las carga en Supabase y Vercel. Correr una sola vez: node scripts/activar-avisos.mjs
// No muestra ni guarda ninguna clave privada. Con --simular no cambia nada.
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT = "tptoidcnnsttwofoxqtd";
const dryRun = process.argv.includes("--simular");
const cwd = join(dirname(fileURLToPath(import.meta.url)), "..");
function run(command, input = "") {
  const r = spawnSync(command, { cwd, input, shell: true, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`Falló: ${command.split(" ").slice(0, 3).join(" ")}\n${(r.stderr || r.stdout).slice(0, 600)}`);
  return r.stdout;
}

const folder = mkdtempSync(join(tmpdir(), "avisos-"));
try {
  // Cambiar las claves invalida los avisos de quienes ya los activaron.
  if (/VAPID_PRIVATE_KEY/.test(run(`supabase secrets list --remote=${PROJECT}`))) throw new Error("Las claves ya están cargadas. No hice ningún cambio.");
  const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
  const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]).toString("base64url");
  const cronSecret = randomBytes(32).toString("hex");
  const env = join(folder, "claves.env"), sql = join(folder, "clave.sql");
  writeFileSync(env, `VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${jwk.d}\nPUSH_CRON_SECRET=${cronSecret}\n`, { mode: 0o600 });
  writeFileSync(sql, `delete from vault.secrets where name = 'gym_agent_push_cron_secret';\nselect vault.create_secret('${cronSecret}', 'gym_agent_push_cron_secret') is not null as ok;\n`, { mode: 0o600 });
  if (dryRun) console.log(`Simulación correcta: clave pública de ${publicKey.length} caracteres, privada de ${jwk.d.length}. No cambié nada.`);
  else {
    // La clave privada va al final: si algo falla antes, se puede volver a correr.
    run("vercel env add NEXT_PUBLIC_VAPID_PUBLIC_KEY --project gym-agent --environment preview,production --no-sensitive --force --yes", publicKey);
    console.log("1/3 Clave pública cargada en Vercel.");
    run(`supabase db query --remote=${PROJECT} --yes -f "${sql}"`);
    console.log("2/3 Clave de la tarea cargada en la base.");
    run(`supabase secrets set --remote=${PROJECT} --env-file "${env}" --yes`);
    console.log("3/3 Claves cargadas en el servicio de avisos.\nListo. Falta volver a publicar la app para que tome la clave.");
  }
} catch (error) {
  console.error(error.message); process.exitCode = 1;
} finally { rmSync(folder, { recursive: true, force: true }); }
