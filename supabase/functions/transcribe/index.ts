// Pasa a texto un audio corto del coach con Gemini. El audio no se guarda en ningún lado.
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const env = (k: string) => Deno.env.get(k)?.trim() || "";
const MAX_BYTES = 5_000_000; // dos minutos a 16 kHz son 3,9 MB

function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

const isWav = (b: Uint8Array) => b.length > 44 && String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WAVE";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  // La app pregunta si está publicada antes de grabar.
  if (req.method === "GET") return json({ ok: Boolean(env("GEMINI_API_KEY")) }, env("GEMINI_API_KEY") ? 200 : 503);
  if (req.method !== "POST") return json({ error: "bad_request" }, 405);
  try {
    const key = env("GEMINI_API_KEY");
    if (!key) return json({ error: "no_llm" }, 503);
    const base = env("SUPABASE_URL"), auth = { Authorization: req.headers.get("Authorization") ?? "", apikey: env("SUPABASE_ANON_KEY") };
    const who = await fetch(`${base}/auth/v1/user`, { headers: auth });
    if (!who.ok) return json({ error: "unauthorized" }, 401);
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return json({ error: "too_long" }, 413);
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > MAX_BYTES) return json({ error: "too_long" }, 413);
    if (!isWav(bytes)) return json({ error: "bad_audio" }, 400);

    const list = await fetch(`${base}/rest/v1/exercises?select=name,aliases&order=name`, { headers: auth }).then((r) => r.ok ? r.json() : []).catch(() => []);
    const words = (list as { name: string; aliases: string[] | null }[]).map((e) => [e.name, ...(e.aliases ?? []).slice(0, 4)].join(", ")).join("; ").slice(0, 9000);
    const prompt = `Transcribí el audio. Es una persona de Argentina que le habla a su entrenador en el gimnasio, a veces con música y ruido de fondo.
- Escribí lo que dice, con sus palabras. No resumas, no corrijas lo que quiso decir y no contestes.
- Números en cifras: "10 con 40 kilos", "3 series de 12", "5 km en 28 minutos". El peso con decimales va con coma: "22,5 kilos".
- Si se corrige al hablar, dejá la corrección ("no, perdón, eran 12").
- Ignorá la letra de la música y a otras personas de fondo.
- Si no habla nadie o no se entiende, text va vacío. No inventes.
Nombres de ejercicios que puede decir, para escribirlos bien: ${words}`;

    const configured = env("COACH_MODEL");
    const models = [...new Set([env("TRANSCRIBE_MODEL"), configured.startsWith("gemini") ? configured : "", "gemini-3.5-flash-lite", "gemini-flash-latest"].filter(Boolean))];
    const body = JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }, { inlineData: { mimeType: "audio/wav", data: toBase64(bytes) } }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 1500, responseMimeType: "application/json", responseSchema: { type: "OBJECT", properties: { text: { type: "STRING" } }, required: ["text"] } },
    });
    let status = 0, limit = "";
    const full = new Set<string>(); // sin cupo: insistir con el mismo modelo solo gasta más
    // Gemini a veces responde "saturado" por un instante: se insiste antes de avisar.
    const tries = [models[0], ...models.slice(1), models[0], models.at(-1)!].slice(0, 4), started = Date.now();
    for (const [i, model] of tries.entries()) {
      if (Date.now() - started > 22000) break;
      if (full.has(model)) continue;
      if (i) await new Promise((done) => setTimeout(done, 350 * i));
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST", signal: AbortSignal.timeout(12000), headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body }).catch(() => null);
      if (!r) { status = 504; continue; }
      status = r.status;
      if (!r.ok) {
        const detail = await r.text();
        if (r.status === 429) { full.add(model); limit = `${model} ${[...detail.matchAll(/"quota(?:Id|Value)": *"([^"]+)"/g)].map((x) => x[1]).join(" ")}`; }
        console.error("transcribe", model, r.status, limit || detail.slice(0, 300));
        continue;
      }
      const data = await r.json();
      const raw = (data.candidates?.[0]?.content?.parts ?? []).filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text ?? "").join("");
      try { return json({ text: String(JSON.parse(raw).text ?? "").replace(/\s+/g, " ").trim().slice(0, 2000) }); }
      catch { console.error("transcribe", model, "respuesta sin formato"); }
    }
    return json({ error: status === 429 ? "busy" : "llm_failed", upstream: status, ...(limit ? { limit } : {}) }, status === 429 ? 429 : 502);
  } catch (e) {
    console.error("transcribe", e instanceof Error ? e.message : e);
    return json({ error: "failed" }, 500);
  }
});
