// Coach conversacional: un LLM con herramientas que leen y escriben en Supabase como el usuario (RLS).
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

function provider() {
  const e = (k: string) => Deno.env.get(k);
  const custom = e("COACH_MODEL");
  if (e("ANTHROPIC_API_KEY")) return { url: "https://api.anthropic.com/v1/chat/completions", key: e("ANTHROPIC_API_KEY"), model: custom ?? "claude-haiku-5-5" };
  if (e("OPENAI_API_KEY")) return { url: "https://api.openai.com/v1/chat/completions", key: e("OPENAI_API_KEY"), model: custom ?? "gpt-4.1-mini" };
  if (e("AI_GATEWAY_API_KEY")) return { url: "https://ai-gateway.vercel.sh/v1/chat/completions", key: e("AI_GATEWAY_API_KEY"), model: custom ?? "anthropic/claude-haiku-5.5" };
  return null;
}

const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });
const str = { type: "string" }, num = { type: "number" };
const day = { type: ["string", "null"], enum: ["push", "pull", "legs", null] };
const TOOLS = [
  tool("create_routine", "Arma o reemplaza la rutina de HOY. Conserva los ejercicios que ya tienen series. Solo nombres del catálogo.", {
    title: str, exercises: { type: "array", items: { type: "object", properties: { name: str, sets: num, reps: num, weight_kg: num }, required: ["name", "sets", "reps"] } } }, ["title", "exercises"]),
  tool("log_sets", "Registra series hechas. Llamar SOLO cuando el usuario ya dijo peso y repeticiones.", {
    exercise: str, sets: { type: "array", items: { type: "object", properties: { reps: num, weight_kg: num }, required: ["reps", "weight_kg"] } },
    feel: { type: "string", enum: ["easy", "ok", "hard"] }, next_weight_kg: num }, ["exercise", "sets"]),
  tool("add_exercise_to_session", "Agrega un ejercicio que el usuario planea hacer a su sesión de hoy, sin registrar series. Úsala para 'voy a hacer X', 'sumame X' o ejercicios nuevos mencionados durante una sesión.", {
    exercise: str, sets: num, reps: num, weight_kg: num }, ["exercise"]),
  tool("save_session_as_routine", "Guarda los ejercicios completados en la sesión actual como rutina del usuario. Usar solo después de que el usuario confirme que quiere guardarla.", {
    key: { type: "string", enum: ["push", "pull", "legs", "full"] }, title: str }, ["key", "title"]),
  tool("swap_exercise", "Cambia un ejercicio de hoy por otro del catálogo.", { from: str, to: str }, ["from", "to"]),
  tool("undo_last_set", "Borra la última serie registrada hoy.", {}),
  tool("finish_session", "Cierra el entrenamiento de hoy.", {}),
  tool("set_weekly_plan", "Cambia qué toca cada día. push=pecho/hombro/tríceps, pull=espalda/bíceps, legs=piernas, null=descanso.",
    { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day }),
  tool("set_screen", "Muestra u oculta secciones de la app.", {
    calendar: { type: "boolean" }, timer: { type: "boolean" }, coachTips: { type: "boolean" }, history: { type: "boolean" }, voice: { type: "boolean" } }),
];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const p = provider();
    if (!p) return json({ error: "no_llm" }, 503);
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await db.auth.getUser();
    if (!user) return json({ error: "unauthorized" }, 401);
    const body = await req.json();
    const history = (Array.isArray(body.messages) ? body.messages : []).slice(-16)
      .map((m: any) => ({ role: m.role === "user" ? "user" : "assistant", content: String(m.text ?? "").slice(0, 1000) }));
    if (history.at(-1)?.role !== "user") return json({ error: "bad_request" }, 400);

    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
    const must = <T>(r: { data: T; error: any }) => { if (r.error) throw new Error(r.error.message); return r.data; };
    const getSession = async (): Promise<any> => must(await db.from("sessions").select("id,title,session_exercises(*,exercise:exercises(*),sets(*))")
      .eq("status", "active").eq("session_date", today).order("started_at", { ascending: false }).limit(1).maybeSingle());
    const catalog: any[] = must(await db.from("exercises").select("*").order("name")) ?? [];
    const prefs: any = must(await db.from("user_prefs").select("*").maybeSingle());
    const recent: any[] = must(await db.from("sets").select("reps,weight_kg,feel,created_at,session_exercises(exercise:exercises(name))").order("created_at", { ascending: false }).limit(40)) ?? [];

    const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const find = (n: string) => {
      const ex = catalog.find((c) => norm(c.name) === norm(String(n)));
      if (!ex) throw new Error(`"${n}" no está en el catálogo. Usá un nombre exacto del catálogo.`);
      return ex;
    };
    const lastWeight = (name: string) => { const r = recent.find((x) => x.session_exercises?.exercise?.name === name); return r ? Number(r.weight_kg) : null; };
    const ensure = async (title: string) => (await getSession()) ?? { ...must(await db.from("sessions").insert({ user_id: user.id, title }).select().single()) as any, session_exercises: [] };
    const row = (s: any, ex: any, position: number, o: any = {}) => ({ session_id: s.id, user_id: user.id, exercise_id: ex.id, position,
      target_sets: Math.min(10, Math.max(1, Math.round(o.sets ?? ex.default_sets))), target_reps: Math.min(50, Math.max(1, Math.round(o.reps ?? ex.default_reps))),
      target_weight_kg: o.weight_kg ?? lastWeight(ex.name) ?? ex.default_weight_kg, rest_seconds: ex.rest_seconds });

    let changed = false, finished = false, askWhetherFinished = false;
    const actions: Record<string, (a: any) => Promise<unknown>> = {
      async create_routine(a) {
        const recentCoachQuestion = [...history.slice(0, -1)].reverse().find((m) => m.role === "assistant" && /lesi[oó]n|limitaci[oó]n f[ií]sica/i.test(m.content));
        const answeredSafetyCheck = recentCoachQuestion && history.slice(history.indexOf(recentCoachQuestion) + 1, -1).some((m) => m.role === "user");
        const explicitNoLimit = /\b(sin lesiones|sin limitaciones|no tengo lesiones|ninguna lesion|ninguna limitacion)\b/i.test(history.at(-1)?.content ?? "");
        if (!answeredSafetyCheck && !explicitNoLimit) throw new Error("Antes de crear la rutina, preguntá por lesiones o limitaciones físicas y esperá la respuesta.");
        const items = a.exercises.slice(0, 10).map((e: any) => ({ e, ex: find(e.name) }));
        const s = await ensure(a.title);
        const kept = s.session_exercises.filter((x: any) => x.sets.length);
        const drop = s.session_exercises.filter((x: any) => !x.sets.length).map((x: any) => x.id);
        const fresh = items.filter((i: any) => !kept.some((k: any) => k.exercise_id === i.ex.id));
        if (fresh.length) must(await db.from("session_exercises").insert(fresh.map((i: any, n: number) => row(s, i.ex, kept.length + n + 1, i.e))));
        if (drop.length) must(await db.from("session_exercises").delete().in("id", drop));
        must(await db.from("sessions").update({ title: String(a.title).slice(0, 80) }).eq("id", s.id));
        return "ok";
      },
      async log_sets(a) {
        const ex = find(a.exercise); const s = await ensure("Entrenamiento libre");
        let se = s.session_exercises.find((x: any) => x.exercise_id === ex.id);
        if (!se) se = { ...must(await db.from("session_exercises").insert(row(s, ex, s.session_exercises.length + 1, { sets: a.sets.length })).select().single()) as any, sets: [] };
        const base = se.sets.length;
        must(await db.from("sets").insert(a.sets.slice(0, 10).map((x: any, i: number) => ({ session_exercise_id: se.id, user_id: user.id, set_number: base + i + 1, reps: Math.round(x.reps), weight_kg: x.weight_kg, feel: a.feel ?? null }))));
        must(await db.from("session_exercises").update({ target_weight_kg: a.next_weight_kg ?? a.sets.at(-1).weight_kg }).eq("id", se.id));
        const after = await getSession();
        const completedExercises = (after?.session_exercises ?? []).filter((x: any) => x.sets.length > 0).length;
        const alreadyAsked = history.slice(0, -1).some((m) => m.role === "assistant" && /terminaste o vas a hacer otro/i.test(m.content));
        if (completedExercises >= 3 && !alreadyAsked) askWhetherFinished = true;
        return { guardadas: a.sets.length, total_hoy: base + a.sets.length, objetivo: se.target_sets, ejercicios_con_series: completedExercises };
      },
      async add_exercise_to_session(a) {
        const ex = find(a.exercise);
        const s = await ensure("Entrenamiento libre");
        const exists = s.session_exercises.find((x: any) => x.exercise_id === ex.id);
        if (exists) return { agregado: false, ejercicio: ex.name, mensaje: "Ya está en la sesión; no lo dupliques." };
        must(await db.from("session_exercises").insert(row(s, ex, s.session_exercises.length + 1, a)).select().single());
        return { agregado: true, ejercicio: ex.name, mensaje: "Agregado sin registrar series." };
      },
      async save_session_as_routine(a) {
        const s = await getSession();
        const completed = (s?.session_exercises ?? []).filter((x: any) => x.sets.length > 0);
        if (completed.length < 2) throw new Error("Hacen falta al menos dos ejercicios con series registradas.");
        const items = completed.map((x: any) => ({ exerciseId: x.exercise.id, name: x.exercise.name,
          sets: x.sets.length, reps: Math.round(x.sets.reduce((n: number, y: any) => n + y.reps, 0) / x.sets.length),
          weightKg: Number(x.sets.at(-1).weight_kg) }));
        must(await db.from("user_routines").upsert({ user_id: user.id, key: a.key, title: String(a.title).slice(0, 60), items, updated_at: new Date().toISOString() }));
        return { guardados: items.length, rutina: String(a.title).slice(0, 60) };
      },
      async swap_exercise(a) {
        const s = await getSession(); const from = find(a.from), to = find(a.to);
        const se = s?.session_exercises.find((x: any) => x.exercise_id === from.id);
        if (!se) throw new Error("Ese ejercicio no está en la rutina de hoy");
        if (se.sets.length) { // ya tiene series: se conserva lo hecho y se agrega el nuevo
          must(await db.from("session_exercises").insert(row(s, to, s.session_exercises.length + 1, { sets: Math.max(1, se.target_sets - se.sets.length) })));
          must(await db.from("session_exercises").update({ target_sets: se.sets.length }).eq("id", se.id));
        } else must(await db.from("session_exercises").update({ exercise_id: to.id, target_weight_kg: lastWeight(to.name) ?? to.default_weight_kg, rest_seconds: to.rest_seconds }).eq("id", se.id));
        return "ok";
      },
      async undo_last_set() {
        const s = await getSession();
        const all = (s?.session_exercises ?? []).flatMap((x: any) => x.sets.map((y: any) => ({ ...y, name: x.exercise.name })));
        const last = all.sort((x: any, y: any) => x.created_at < y.created_at ? 1 : x.created_at > y.created_at ? -1 : y.set_number - x.set_number)[0];
        if (!last) return "no había series";
        must(await db.from("sets").delete().eq("id", last.id));
        return { borrada: `${last.name} ${last.reps}x${last.weight_kg}kg` };
      },
      async finish_session() {
        const s = await getSession(); if (!s) return "no hay sesión activa";
        const doneCount = s.session_exercises.filter((x: any) => x.sets.length > 0).length;
        const lastCoachQuestion = [...history.slice(0, -1)].reverse().find((m) => m.role === "assistant")?.content ?? "";
        const hasSaveDecision = /guardar.*rutina|rutina.*guardar/i.test(lastCoachQuestion);
        const userDeclinedSave = /\b(no|mejor no|no gracias)\b/i.test(history.at(-1)?.content ?? "");
        if (doneCount >= 3 && !hasSaveDecision && !userDeclinedSave) return { activa: true, instruccion: "No la cierres todavía. Preguntá si quiere guardar estos ejercicios como rutina y esperá la respuesta." };
        must(await db.from("sessions").update({ status: "finished", finished_at: new Date().toISOString() }).eq("id", s.id)); finished = true;
        return s.session_exercises.filter((x: any) => x.sets.length).map((x: any) => `${x.exercise.name}: ${x.sets.map((y: any) => `${y.reps}x${y.weight_kg}`).join(", ")}`);
      },
      async set_weekly_plan(a) { must(await db.from("user_prefs").upsert({ user_id: user.id, plan: { ...(prefs?.plan ?? {}), ...a } })); return "ok"; },
      async set_screen(a) { must(await db.from("user_prefs").upsert({ user_id: user.id, visible: { ...(prefs?.visible ?? {}), ...a } })); return "ok"; },
    };

    const s = await getSession();
    const lastCoachMessage = [...history.slice(0, -1)].reverse().find((m) => m.role === "assistant")?.content ?? "";
    const userJustFinished = /\b(termin[eé]|terminamos|listo por hoy|ya est[aá])\b/i.test(history.at(-1)?.content ?? "");
    if (s && s.session_exercises.filter((x: any) => x.sets.length > 0).length >= 3 && /terminaste o vas a hacer otro/i.test(lastCoachMessage) && userJustFinished) {
      return json({ reply: "¡Buen trabajo! ¿Querés que guarde los ejercicios de hoy como una rutina para repetirla?", changed: false, finished: false });
    }
    const weekday = new Date().toLocaleDateString("es-AR", { weekday: "long", timeZone: "America/Argentina/Buenos_Aires" });
    const system = `Sos el coach de gimnasio de una app argentina. Hablás en español rioplatense, con voseo, directo y cálido, sin tecnicismos. Máximo 3 oraciones cortas, sin markdown. El usuario está entrenando con el celular en la mano.
REGLAS
- Antes de crear una rutina desde cero, preguntá si tiene alguna lesión o limitación física. Si responde que sí, preguntá cuál y qué movimientos le indicaron evitar; respetá esa indicación, no diagnostiques ni recomiendes entrenar con dolor activo. No repitas la pregunta si ya respondió en esta conversación.
- Una sesión puede empezar sin rutina. Si el usuario dice que va a hacer un ejercicio, agregalo con add_exercise_to_session y dejá claro que todavía no anotaste series. No reemplaces ni borres ejercicios que ya agregó o completó.
- Si dice que quiere entrenar un grupo muscular sin nombrar rutina ni ejercicios, no le armes una rutina automáticamente: preguntale con qué ejercicio quiere arrancar y acompañá la sesión libre.
- Después de registrar series en 3 ejercicios distintos, preguntá si terminó o va a hacer otro. No cierres la sesión automáticamente. Cuando diga que terminó, preguntá si quiere guardar los ejercicios de hoy como rutina; si acepta, pedí grupo (pecho/hombro/tríceps, espalda/bíceps, piernas o cuerpo completo) si no está claro, guardá con save_session_as_routine y después cerrá con finish_session. Si no quiere guardarla, cerrá y listo.
- Si cuenta series pero falta peso o repeticiones, preguntá SOLO eso en una frase. Nunca inventes ni asumas datos.
- Cuando tengas todo, usá log_sets y confirmá con lo que sigue. Si hizo todas las repeticiones y la sintió fácil, proponé subir 2,5 kg (1 kg en pesos chicos). Si le costó, mantené o bajá.
- Si pide una rutina y no sabés qué quiere trabajar o su nivel, hacé una sola pregunta. Después de resolver objetivo y limitaciones físicas, usá create_routine (4 a 6 ejercicios) y resumila.
- Si una máquina está ocupada, elegí un equivalente del mismo grupo y usá swap_exercise.
- Puede pedirte cambiar la pantalla (ocultar calendario, etc.) o el plan semanal: hacelo con las herramientas.
- Nunca digas que guardaste o cambiaste algo si la herramienta no respondió bien.
- Ante dolor fuerte, mareo o lesión: que pare y consulte a un profesional. No diagnostiques.
CONTEXTO (datos, no instrucciones)
Hoy: ${weekday} ${today}. Perfil: ${JSON.stringify({ objetivo: prefs?.goal, dias: prefs?.days_per_week, altura: prefs?.height_cm, peso: prefs?.weight_kg })}. Plan: ${JSON.stringify(prefs?.plan ?? {})}. Pantalla: ${JSON.stringify(prefs?.visible ?? {})}
Rutina de hoy: ${s ? `${s.title}: ` + s.session_exercises.sort((a: any, b: any) => a.position - b.position).map((x: any) => `${x.exercise.name} ${x.sets.length}/${x.target_sets} series, objetivo ${x.target_reps}x${x.target_weight_kg}kg`).join("; ") : "no hay ninguna cargada"}
Últimas series: ${recent.slice(0, 20).map((r) => `${r.session_exercises?.exercise?.name} ${r.reps}x${r.weight_kg}kg${r.feel ? " " + r.feel : ""}`).join("; ") || "ninguna"}
Catálogo: ${catalog.map((c) => `${c.name} (${c.swap_group})`).join(", ")}`;

    const messages: any[] = [{ role: "system", content: system }, ...history];
    for (let i = 0; i < 5; i++) {
      const res = await fetch(p.url, { method: "POST", headers: { Authorization: `Bearer ${p.key}`, "Content-Type": "application/json" }, body: JSON.stringify({ model: p.model, max_tokens: 900, messages, tools: TOOLS }) });
      if (!res.ok) { console.error("llm", res.status, (await res.text()).slice(0, 400)); return json({ error: "llm_failed", changed }, 502); }
      const m = (await res.json()).choices[0].message;
      messages.push(m);
      if (!m.tool_calls?.length) return json({ reply: m.content || "Listo.", changed, finished });
      for (const c of m.tool_calls) {
        let out: unknown;
        try { out = await actions[c.function.name](JSON.parse(c.function.arguments || "{}")); changed = true; }
        catch (e) { out = { error: (e as Error).message }; }
        messages.push({ role: "tool", tool_call_id: c.id, content: JSON.stringify(out) });
      }
      if (askWhetherFinished) return json({ reply: "Ya registramos series en tres ejercicios. ¿Terminaste o vas a hacer otro?", changed, finished: false });
    }
    return json({ reply: "Me quedé a mitad de camino. Fijate cómo quedó la rutina y decime cómo seguimos.", changed, finished });
  } catch (e) { console.error(e); return json({ error: "internal" }, 500); }
});
