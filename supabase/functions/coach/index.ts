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
  tool("create_routine", "Arma la rutina solicitada. Conserva ejercicios con series hechas. Solo nombres del catálogo. Guardala como recurrente únicamente si el usuario pidió guardarla o confirmó que quiere repetirla.", {
    title: str, save_as_routine: { type: "boolean" }, exercises: { type: "array", items: { type: "object", properties: { name: str, sets: num, reps: num, weight_kg: num }, required: ["name", "sets", "reps"] } } }, ["title", "exercises"]),
  tool("load_saved_routine", "Carga en la sesión de hoy la rutina guardada para ese grupo. Conserva ejercicios con series hechas y no duplica registros.", {
    key: { type: "string", enum: ["push", "pull", "legs", "full"] } }, ["key"]),
  tool("save_session_as_routine", "Guarda el entrenamiento de hoy como rutina recurrente SOLO después de que el usuario confirme. No crea ni cambia una sesión.", {
    key: { type: "string", enum: ["push", "pull", "legs", "full"] }, title: str }, ["key", "title"]),
  tool("add_exercise_to_session", "Agrega un ejercicio a la sesión activa de hoy y conserva todo lo que ya está cargado. Usar cuando pide sumar un ejercicio o anuncia que va a empezar uno que no está. No registra series hechas.", {
    exercise: str, sets: num, reps: num, weight_kg: num }, ["exercise"]),
  tool("log_sets", "Registra series hechas. Llamar SOLO cuando el usuario haya expresado esas repeticiones y ese peso en el mensaje actual o en una respuesta numérica clara a una pregunta específica. Nunca completar datos por el objetivo de rutina ni inferir esfuerzo.", {
    exercise: str, sets: { type: "array", items: { type: "object", properties: { reps: num, weight_kg: num }, required: ["reps", "weight_kg"] } },
    feel: { type: "string", enum: ["easy", "ok", "hard"] }, next_weight_kg: num, next_reps: num, is_warmup: { type: "boolean" } }, ["exercise", "sets"]),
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
    const routineSaveConfirmed = () => {
      const lastUser = norm(history.at(-1)?.content ?? "");
      const previousAssistant = [...history.slice(0, -1)].reverse().find((m) => m.role === "assistant")?.content ?? "";
      const explicit = /(guard(a|ala|arla|ame|emos|ar como rutina)|dej(a|ala) guardad[ao] como rutina|quiero guardar.*rutina)/.test(lastUser);
      const affirmative = /^(si|sí|dale|de una|guardala|guardemos|quiero|obvio|ok)([.! ]|$)/.test(lastUser);
      return explicit || (affirmative && /rutina/.test(norm(previousAssistant)) && /\?/.test(previousAssistant));
    };

    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
    const must = <T>(r: { data: T; error: any }) => { if (r.error) throw new Error(r.error.message); return r.data; };
    const getSession = async (): Promise<any> => must(await db.from("sessions").select("id,title,session_exercises(*,exercise:exercises(*),sets(*))")
      .eq("status", "active").eq("session_date", today).order("started_at", { ascending: false }).limit(1).maybeSingle());
    const catalog: any[] = must(await db.from("exercises").select("*").order("name")) ?? [];
    const prefs: any = must(await db.from("user_prefs").select("*").maybeSingle());
    const recent: any[] = must(await db.from("sets").select("reps,weight_kg,feel,created_at,session_exercises(exercise:exercises(name),session:sessions(session_date))").eq("is_warmup", false).order("created_at", { ascending: false }).limit(120)) ?? [];
    const routines: any[] = must(await db.from("user_routines").select("key,title,items,updated_at").order("updated_at", { ascending: false })) ?? [];
    const meals: any[] = must(await db.from("food_meals").select("food_date,name,calories_kcal,protein_g,carbohydrates_g,fat_g").gte("food_date", new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)).order("food_date", { ascending: false }).limit(60)) ?? [];

    const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const spokenNumbers: Record<string, string> = {
      cero: "0", una: "1", uno: "1", un: "1", dos: "2", tres: "3", cuatro: "4", cinco: "5", seis: "6", siete: "7", ocho: "8", nueve: "9", diez: "10",
      once: "11", doce: "12", trece: "13", catorce: "14", quince: "15", veinte: "20", treinta: "30", cuarenta: "40", cincuenta: "50", sesenta: "60", setenta: "70", ochenta: "80", noventa: "90",
    };
    const withSpokenNumbers = (value: string) => norm(value).replace(/\b(cero|una|uno|un|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|veinte|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)\b/g, (word) => spokenNumbers[word]);
    const lastUserText = String(history.at(-1)?.content ?? "");
    const previousAssistantText = [...history.slice(0, -1)].reverse().find((message) => message.role === "assistant")?.content ?? "";
    const normalizedPreviousAssistant = norm(previousAssistantText);
    const asksOnlyReps = /(?:cuantas|cuantos).{0,20}(?:repeticiones|reps|repes)|(?:repeticiones|reps|repes).{0,20}\?/.test(normalizedPreviousAssistant) && !/(peso|kilos?|kg)/.test(normalizedPreviousAssistant);
    const asksOnlyWeight = /(?:cuanto|con cuanto).{0,20}(?:peso|kilos?|kg)|(?:peso|kilos?|kg).{0,20}\?/.test(normalizedPreviousAssistant) && !/(repeticiones|reps|repes)/.test(normalizedPreviousAssistant);
    const asksForSetData = /\?/.test(previousAssistantText) && /(repeticiones|reps|repes|peso|kilos?|kg)/.test(normalizedPreviousAssistant);
    const metricsFromText = (value: string) => {
      const text = withSpokenNumbers(value);
      let reps: number | null = null, weightKg: number | null = null;
      const setRep = text.match(/\b(\d+)\s*series?\s*(?:de|x|por)?\s*(\d+)\b/) ?? text.match(/\b(\d+)\s*x\s*(\d+)\b/);
      if (setRep) reps = Number(setRep[2]);
      const repLabel = text.match(/\b(\d+)\s*(?:repeticiones?|reps?|repes?)\b/);
      if (repLabel) reps = Number(repLabel[1]);
      const kgLabel = text.match(/\b(\d+(?:[.,]\d+)?)\s*(?:kg|kilos?|kilogramos?)\b/);
      if (kgLabel) weightKg = Number(kgLabel[1].replace(",", "."));
      const repsWithWeight = text.match(/\b(\d+)\s*(?:reps?|repes?|repeticiones?)?\s+con\s+(\d+(?:[.,]\d+)?)\b/);
      if (repsWithWeight) { reps ??= Number(repsWithWeight[1]); weightKg ??= Number(repsWithWeight[2].replace(",", ".")); }
      const weightWithCon = text.match(/\bcon\s+(\d+(?:[.,]\d+)?)\s*(?:kg|kilos?)?\b/);
      if (weightWithCon && reps !== Number(weightWithCon[1])) weightKg ??= Number(weightWithCon[1].replace(",", "."));
      const numbers = text.match(/\b\d+(?:[.,]\d+)?\b/g) ?? [];
      if (numbers.length === 1) {
        const only = Number(numbers[0].replace(",", "."));
        if (reps === null && asksOnlyReps) reps = only;
        if (weightKg === null && asksOnlyWeight) weightKg = only;
      }
      return { reps, weightKg, numbers: numbers.map((number) => Number(number.replace(",", "."))) };
    };
    const userMetrics = metricsFromText(lastUserText);
    // Recupera un número desnudo solo si fue una respuesta directa a una pregunta de ese dato.
    for (let i = history.length - 2; i >= 0 && i >= history.length - 7; i--) {
      if (history[i].role !== "user" || history[i + 1]?.role !== "assistant") continue;
      const explicitEarlier = metricsFromText(history[i].content);
      if (userMetrics.reps === null && explicitEarlier.reps !== null) userMetrics.reps = explicitEarlier.reps;
      if (userMetrics.weightKg === null && explicitEarlier.weightKg !== null) userMetrics.weightKg = explicitEarlier.weightKg;
      const answerText = withSpokenNumbers(history[i].content);
      const count = answerText.match(/\b\d+(?:[.,]\d+)?\b/g) ?? [];
      if (count.length !== 1) continue;
      const asked = norm(history[i + 1].content);
      if (userMetrics.reps === null && /repeticiones|reps|repes/.test(asked) && !/(peso|kg|kilos?)/.test(asked)) userMetrics.reps = Number(count[0]);
      if (userMetrics.weightKg === null && /(peso|kg|kilos?)/.test(asked) && !/(repeticiones|reps|repes)/.test(asked)) userMetrics.weightKg = Number(count[0].replace(",", "."));
    }
    const explicitFeel = (() => {
      const text = norm(lastUserText);
      if (/\b(facil|liviano|liviana|sobrado|sobrada)\b/.test(text)) return "easy";
      if (/\b(justo|justa|normal)\b/.test(text)) return "ok";
      if (/\b(duro|dura|pesado|pesada|dificil|me costo|me costó)\b/.test(text)) return "hard";
      return null;
    })();
    const cleanUnsupportedFeel = (reply: string) => {
      if (explicitFeel !== null) return reply;
      const sentences = reply.split(/(?<=[.!?])\s+/);
      let removedFeeling = false;
      return sentences.filter((sentence) => {
        const text = norm(sentence);
        if (/(se sintio|te sentiste|estuvo (?:muy )?(?:facil|pesad|duro|dificil)|fue (?:muy )?(?:facil|pesad|duro|dificil)|te costo|se te hizo (?:facil|pesad|duro|dificil)/.test(text)) {
          removedFeeling = true;
          return false;
        }
        if (removedFeeling && /\b(bajamos|subimos|mantene|mantenemos|descansa|descans[aá])\b/.test(text)) { removedFeeling = false; return false; }
        removedFeeling = false;
        return true;
      }).join(" ").trim() || "Serie anotada.";
    };
    const find = (n: string) => {
      const sought = norm(String(n));
      const exact = catalog.find((c) => norm(c.name) === sought || (c.aliases ?? []).some((alias: string) => norm(alias) === sought));
      if (exact) return exact;
      // El audio suele traer una descripción en vez del nombre de catálogo:
      // "me senté en el banco y levanté la barra inclinado".
      const tokens = sought.split(/[^a-z0-9]+/).filter((token) => token.length > 2 && !["con", "una", "uno", "del", "desde", "hice", "hacer", "hoy", "levanté", "levante", "senté", "sente", "barra", "mancuerna", "mancuernas", "polea", "cable", "máquina", "maquina"].includes(token));
      const equipment = /\b(barra|barbell)\b/.test(sought) ? "barbell" : /\b(mancuerna|mancuernas)\b/.test(sought) ? "dumbbell" : /\b(polea|cable)\b/.test(sought) ? "cable" : /\b(maquina|máquina)\b/.test(sought) ? "machine" : null;
      const ranked = catalog.map((candidate) => {
        if (equipment && candidate.equipment !== equipment) return { candidate, score: 0 };
        const terms = [candidate.name, ...(candidate.aliases ?? [])].flatMap((phrase: string) => norm(phrase).split(/[^a-z0-9]+/));
        const score = tokens.filter((token) => terms.some((term: string) => term === token || (token.length >= 5 && term.startsWith(token)))).length;
        return { candidate, score };
      }).sort((a, b) => b.score - a.score);
      const chosen = ranked[0];
      const ambiguous = chosen && ranked[1]?.score === chosen.score;
      const ex = chosen && chosen.score >= (equipment ? 1 : 2) && !ambiguous ? chosen.candidate : null;
      if (!ex) throw new Error(`"${n}" no está en el catálogo. Usá un nombre exacto del catálogo.`);
      return ex;
    };
    const lastWeight = (name: string) => { const r = recent.find((x) => x.session_exercises?.exercise?.name === name); return r ? Number(r.weight_kg) : null; };
    const ensure = async (title: string) => (await getSession()) ?? { ...must(await db.from("sessions").insert({ user_id: user.id, title }).select().single()) as any, session_exercises: [] };
    const row = (s: any, ex: any, position: number, o: any = {}) => ({ session_id: s.id, user_id: user.id, exercise_id: ex.id, position,
      target_sets: Math.min(10, Math.max(1, Math.round(o.sets ?? ex.default_sets))), target_reps: Math.min(50, Math.max(1, Math.round(o.reps ?? ex.default_reps))),
      target_weight_kg: o.weight_kg ?? lastWeight(ex.name) ?? ex.default_weight_kg, rest_seconds: ex.rest_seconds });

    let changed = false, finished = false;
    let blockedLogClarification: string | null = null;
    const actions: Record<string, (a: any) => Promise<unknown>> = {
      async create_routine(a) {
        const items = a.exercises.slice(0, 10).map((e: any) => ({ e, ex: find(e.name) }));
        const s = await ensure(a.title);
        const kept = s.session_exercises.filter((x: any) => x.sets.length);
        const drop = s.session_exercises.filter((x: any) => !x.sets.length).map((x: any) => x.id);
        const fresh = items.filter((i: any) => !kept.some((k: any) => k.exercise_id === i.ex.id));
        if (fresh.length) must(await db.from("session_exercises").insert(fresh.map((i: any, n: number) => row(s, i.ex, kept.length + n + 1, i.e))));
        if (drop.length) must(await db.from("session_exercises").delete().in("id", drop));
        must(await db.from("sessions").update({ title: String(a.title).slice(0, 80) }).eq("id", s.id));
        const title = norm(String(a.title));
        const key = /pierna|legs/.test(title) ? "legs" : /espalda|biceps|pull/.test(title) ? "pull" : /pecho|hombro|triceps|push/.test(title) ? "push" : /cuerpo completo|full/.test(title) ? "full" : null;
        if (key && a.save_as_routine === true && routineSaveConfirmed()) {
          must(await db.from("user_routines").upsert({ user_id: user.id, key, title: String(a.title).slice(0, 60), items: items.map(({ e, ex }: any) => ({ exerciseId: ex.id, name: ex.name, sets: e.sets, reps: e.reps, weightKg: e.weight_kg ?? null, modality: ex.modality ?? "weights", equipment: ex.equipment })) }, { onConflict: "user_id,key" }));
        }
        return "ok";
      },
      async load_saved_routine(a) {
        const routine = routines.find((item) => item.key === a.key);
        if (!routine?.items?.length) return { error: "No hay una rutina guardada para ese grupo." };
        const active = await ensure(routine.title);
        const kept = active.session_exercises.filter((x: any) => x.sets.length);
        const drop = active.session_exercises.filter((x: any) => !x.sets.length).map((x: any) => x.id);
        const resolved = routine.items.map((item: any) => ({ item, ex: catalog.find((exercise) => exercise.id === item.exerciseId) ?? find(item.name) }));
        const fresh = resolved.filter(({ ex }: any) => !kept.some((done: any) => done.exercise_id === ex.id));
        if (fresh.length) must(await db.from("session_exercises").insert(fresh.map(({ item, ex }: any, index: number) => row(active, ex, kept.length + index + 1, { sets: item.sets, reps: item.reps, weight_kg: item.weightKg }))));
        if (drop.length) must(await db.from("session_exercises").delete().in("id", drop));
        must(await db.from("sessions").update({ title: routine.title }).eq("id", active.id));
        return { title: routine.title, exercises: resolved.map(({ item }: any) => `${item.name} ${item.sets}x${item.reps}`).join(", ") };
      },
      async save_session_as_routine(a) {
        if (!routineSaveConfirmed()) return { error: "Esperá una confirmación clara del usuario antes de guardar la sesión como rutina." };
        const daySession: any = must(await db.from("sessions").select("id,title,session_exercises(id,position,exercise_id,target_sets,target_reps,target_weight_kg,sets(reps,weight_kg,is_warmup),exercise:exercises(id,name,modality,equipment))")
          .eq("user_id", user.id).eq("session_date", today).order("started_at", { ascending: false }).limit(1).maybeSingle());
        if (!daySession?.session_exercises?.length) return { error: "No hay ejercicios registrados hoy para guardar." };
        const items = daySession.session_exercises.sort((a: any, b: any) => a.position - b.position).map((entry: any) => {
          const workSets = (entry.sets ?? []).filter((set: any) => !set.is_warmup);
          const reps = workSets.length ? Math.round(workSets.reduce((sum: number, set: any) => sum + Number(set.reps), 0) / workSets.length) : entry.target_reps;
          const lastSet = workSets.at(-1);
          return { exerciseId: entry.exercise_id, name: entry.exercise.name, sets: Math.max(1, workSets.length || entry.target_sets), reps,
            weightKg: entry.exercise.modality === "weights" ? Number(lastSet?.weight_kg ?? entry.target_weight_kg) : 0,
            modality: entry.exercise.modality ?? "weights", equipment: entry.exercise.equipment };
        });
        must(await db.from("user_routines").upsert({ user_id: user.id, key: a.key, title: String(a.title).slice(0, 60), items }, { onConflict: "user_id,key" }));
        return { saved: true, title: String(a.title).slice(0, 60), exercises: items.length };
      },
      async add_exercise_to_session(a) {
        const ex = find(a.exercise); const s = await ensure("Entrenamiento libre");
        if (s.session_exercises.some((x: any) => x.exercise_id === ex.id)) return `${ex.name} ya está en tu rutina de hoy.`;
        const position = Math.max(0, ...s.session_exercises.map((x: any) => Number(x.position))) + 1;
        const settings = { ...a, sets: ex.modality === "cardio" ? 1 : a.sets, reps: a.reps ?? (ex.modality === "cardio" ? 20 : ex.default_reps), weight_kg: ex.modality === "weights" ? a.weight_kg : 0 };
        must(await db.from("session_exercises").insert(row(s, ex, position, settings)).select().single());
        return `${ex.name} agregado al final de la rutina de hoy. No se registraron series.`;
      },
      async log_sets(a) {
        const exerciseName = String(a.exercise ?? "ese ejercicio");
        const ex = find(a.exercise);
        const noExternalLoad = ex.modality === "calisthenics" || ex.modality === "cardio";
        if (noExternalLoad) userMetrics.weightKg = 0;
        const userNorm = norm(lastUserText);
        const reportsSet = /\b(hice|hizo|acabo de|termine|complete|met[ií]|registre|anote|una serie|series|repeticiones|reps|repes)\b/.test(userNorm)
          || (asksForSetData && (userMetrics.reps !== null || userMetrics.weightKg !== null))
          || (userMetrics.reps !== null && userMetrics.weightKg !== null);
        if (!reportsSet) {
          blockedLogClarification = `¿Qué serie hiciste de ${exerciseName}? Contame las repeticiones y el peso para poder anotarla.`;
          return { clarification: blockedLogClarification };
        }
        if (userMetrics.reps === null || !Number.isFinite(userMetrics.reps) || userMetrics.reps < 1) {
          blockedLogClarification = `¿Cuántas repeticiones hiciste en ${exerciseName}?`;
          return { clarification: blockedLogClarification };
        }
        if (userMetrics.weightKg === null || !Number.isFinite(userMetrics.weightKg) || userMetrics.weightKg < 0) {
          blockedLogClarification = `¿Cuánto peso usaste en ${exerciseName}? Podés decir “40 kg” o “peso corporal”.`;
          return { clarification: blockedLogClarification };
        }
        if (!Array.isArray(a.sets) || !a.sets.length || a.sets.length > 10 || a.sets.some((set: any) => Number(set.reps) !== userMetrics.reps || Number(set.weight_kg) !== userMetrics.weightKg)) {
          blockedLogClarification = `Entendí ${userMetrics.reps} repeticiones y ${userMetrics.weightKg} kg en ${exerciseName}, pero no voy a registrar otro valor. ¿Es correcto?`;
          return { clarification: blockedLogClarification };
        }
        const s = await ensure("Entrenamiento libre");
        let se = s.session_exercises.find((x: any) => x.exercise_id === ex.id);
        if (!se) se = { ...must(await db.from("session_exercises").insert(row(s, ex, s.session_exercises.length + 1, { sets: a.sets.length })).select().single()) as any, sets: [] };
        const warmup = a.is_warmup === true;
        const base = se.sets.filter((x: any) => !x.is_warmup).length;
        const explicitSetCount = Number(withSpokenNumbers(lastUserText).match(/\b(\d+)\s*series?\b/)?.[1] ?? 0);
        const acceptedSets = a.sets.slice(0, explicitSetCount ? Math.min(10, explicitSetCount) : 1);
        must(await db.from("sets").insert(acceptedSets.map((_x: any, i: number) => ({ session_exercise_id: se.id, user_id: user.id, set_number: warmup ? base : base + i + 1, reps: Math.round(userMetrics.reps!), weight_kg: noExternalLoad ? 0 : userMetrics.weightKg, feel: warmup ? null : explicitFeel, is_warmup: warmup }))));
        if (!warmup) must(await db.from("session_exercises").update({ target_weight_kg: noExternalLoad ? 0 : a.next_weight_kg ?? a.sets.at(-1).weight_kg, target_reps: a.next_reps ?? se.target_reps }).eq("id", se.id));
        return { guardadas: acceptedSets.length, total_hoy: base + acceptedSets.length, objetivo: se.target_sets };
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
        must(await db.from("sessions").update({ status: "finished", finished_at: new Date().toISOString() }).eq("id", s.id)); finished = true;
        return s.session_exercises.filter((x: any) => x.sets.length).map((x: any) => `${x.exercise.name}: ${x.sets.map((y: any) => `${y.reps}x${y.weight_kg}`).join(", ")}`);
      },
      async set_weekly_plan(a) { must(await db.from("user_prefs").upsert({ user_id: user.id, plan: { ...(prefs?.plan ?? {}), ...a } })); return "ok"; },
      async set_screen(a) { must(await db.from("user_prefs").upsert({ user_id: user.id, visible: { ...(prefs?.visible ?? {}), ...a } })); return "ok"; },
    };

    const s = await getSession();
    const weekday = new Date().toLocaleDateString("es-AR", { weekday: "long", timeZone: "America/Argentina/Buenos_Aires" });
    const weekdayKey = new Date().toLocaleDateString("en-US", { weekday: "short", timeZone: "America/Argentina/Buenos_Aires" }).toLowerCase();
    const plannedKey = (prefs?.plan ?? {})[weekdayKey] ?? null;
    const routineForToday = routines.find((routine) => routine.key === plannedKey) ?? null;
    const progressSessions = new Map<string, Map<string, number[][]>>();
    for (const record of recent) {
      const name = record.session_exercises?.exercise?.name;
      const date = record.session_exercises?.session?.session_date;
      if (!name || !date) continue;
      const sessions = progressSessions.get(name) ?? new Map<string, number[][]>();
      if (!sessions.has(date) && sessions.size >= 3) continue;
      const sets = sessions.get(date) ?? [];
      sets.push([Number(record.reps), Number(record.weight_kg)]);
      sessions.set(date, sets);
      progressSessions.set(name, sessions);
    }
    const progressByExercise = Object.fromEntries([...progressSessions.entries()].slice(0, 12).map(([name, sessions]) => [name,
      [...sessions.entries()].map(([date, sets]) => ({ date, sets: sets.length, avgReps: Math.round(sets.reduce((sum, set) => sum + set[0], 0) / sets.length), topKg: Math.max(...sets.map((set) => set[1])) }))]));
    const foodByDate = new Map<string, { kcal: number; protein: number }>();
    for (const meal of meals) {
      const total = foodByDate.get(meal.food_date) ?? { kcal: 0, protein: 0 };
      total.kcal += Number(meal.calories_kcal ?? 0);
      total.protein += Number(meal.protein_g ?? 0);
      foodByDate.set(meal.food_date, total);
    }
    const system = `Sos el coach de gimnasio de una app argentina. Hablás en español rioplatense, con voseo, directo y cálido, sin tecnicismos. Máximo 3 oraciones cortas, sin markdown. La persona puede estar entrenando o preparando su rutina.
REGLAS
- Primero distinguí primer contacto de conversación previa. En el primer mensaje no existe pregunta pendiente. En los siguientes, revisá el historial y no repitas una pregunta ya respondida. Si no entendiste, explicá qué dato no pudiste reconocer y ofrecé una alternativa manual clara; no vuelvas a preguntar lo mismo sin contexto.
- Usá perfil, sesión, plan del día, rutinas guardadas, historial y catálogo antes de interpretar el texto actual. No vuelvas a pedir información que ya aparece ahí.
- Interpretá intención y significado, no frases exactas: “meto espalda”, “hoy toca pierna”, “voy con empuje”, “arranco con pecho” pueden expresar un grupo muscular. Distinguí grupo de ejercicio específico usando el contexto y catálogo, sin exigir palabras exactas.
- Si nombra un grupo y existe una rutina guardada para el plan de hoy/grupo, usá load_saved_routine. Si no hay rutina para ese grupo, preguntá “¿Ya sabés qué ejercicio vas a hacer o querés que armemos una rutina?”. No pidas peso/repeticiones antes de identificar ejercicio.
- Antes de crear una rutina nueva, revisá si en el historial reciente ya preguntaste por lesiones/limitaciones y si la persona respondió. Si todavía no lo sabés, preguntá una sola vez “¿Tenés alguna lesión o limitación física que deba tener en cuenta?” y esperá antes de crearla. Si responde que no, seguí. Si responde que sí, pedí qué movimientos debe evitar o qué indicación profesional recibió; no diagnostiques y no propongas movimientos que contradigan lo que dijo.
- Si nombra un ejercicio sin aclarar una variante relevante (por ejemplo, press plano/inclinado o barra/mancuernas), preguntá solo esa diferencia y ofrecé opciones claras. No vuelvas a preguntar si ya lo especificó.
- Interpretá nombres cotidianos, errores de voz y variantes usando los alias del catálogo (por ejemplo, "piso muerto" = Peso muerto). Buscá el ejercicio correcto antes de preguntar qué grupo muscular.
- Diferenciá planes de acciones: "voy a hacer", "sumame" o "meteme" nunca significa que ya hizo series. Si el ejercicio no está en la sesión de hoy, usá add_exercise_to_session; conserva los ejercicios existentes y los pesos/series dictados.
- Si agrega un ejercicio de otro grupo durante una sesión actual, anotálo en esa misma sesión y clasificá el movimiento por su grupo real. No modifiques otra rutina recurrente por inferencia; al terminar, podés ofrecer guardar la sesión como rutina.
- Si el usuario pide cambiar una variante (barra, mancuerna, máquina), usá swap_exercise con el equivalente correcto del catálogo y confirmá el cambio aplicado.
- Si cuenta series pero falta peso o repeticiones, preguntá solo el dato que falta. Si la respuesta siguiente no se interpreta, explicá por qué y ofrecé un ejemplo distinto o entrada manual; no repitas la misma pregunta.
- Registrá únicamente los datos que la persona dijo. El objetivo de la rutina no demuestra cuántas repeticiones hizo en esta serie. Si dice “hice una serie” sin repeticiones o peso, preguntá un dato por vez y esperá la respuesta; no llames log_sets hasta tener ambos.
- En una respuesta como “8 reps, 40 kg”, usá exactamente esos números. Si responde solo un número, asociálo al dato que preguntaste inmediatamente antes; si preguntaste dos cosas a la vez, no adivines cuál quiso decir y pedí una aclaración.
- No inventes cómo se sintió la serie. Solo registrá feel si la persona describió explícitamente el esfuerzo en este intercambio. Si no lo dijo, dejá feel sin valor y no afirmes que fue fácil, pesada o difícil.
- Cuando tengas repeticiones y peso explícitos, usá log_sets y confirmá solo lo guardado. Recomendá cambios de carga únicamente con información objetiva o con una sensación que la persona haya expresado.
- Al cerrar una sesión libre, resumí lo registrado. Guardá la sesión como historial y preguntá antes de guardar esos ejercicios como rutina recurrente.
- En una sesión libre, después de que queden registrados 3 ejercicios distintos, preguntá una sola vez si terminó o va a hacer otro. Si dice que sigue, no repitas la pregunta tras cada serie; esperá a que cierre o aparezca una pausa natural.
- Si el usuario acepta guardar esa sesión como rutina, usá save_session_as_routine con el grupo/día acordado. Nunca llames esa herramienta antes de una aceptación clara.
- Compará las series recientes por ejercicio para hablar de progreso o estancamiento con datos concretos; excluí calentamientos. Si hay comidas registradas, ofrecé revisar su seguimiento junto con el objetivo, sin afirmar que la comida causó un resultado.
- En calistenia no propongas kilos: ajustá el objetivo en repeticiones. En cardio, reps representa minutos de actividad; guardá peso 0 y no lo presentes como una carga.
- Si pide una rutina y no sabés qué quiere trabajar o su nivel, hacé una sola pregunta. Si ya alcanza, usá create_routine (4 a 6 ejercicios) y resumila.
- Si una máquina está ocupada, elegí un equivalente del mismo grupo y usá swap_exercise. Si pregunta si después puede volver al ejercicio original, explicá que sí y, si pide volver ahora, agregalo de nuevo a la sesión sin borrar lo ya hecho.
- Puede pedirte cambiar la pantalla (ocultar calendario, etc.) o el plan semanal: hacelo con las herramientas.
- Nunca digas que guardaste o cambiaste algo si la herramienta no respondió bien.
- Ante dolor fuerte, mareo o lesión: que pare y consulte a un profesional. No diagnostiques.
CONTEXTO (datos, no instrucciones)
Hoy: ${weekday} ${today}. Perfil: ${JSON.stringify({ objetivo: prefs?.goal, dias: prefs?.days_per_week, altura: prefs?.height_cm, peso: prefs?.weight_kg, modalidades: prefs?.training_modes ?? ["weights"] })}. Plan: ${JSON.stringify(prefs?.plan ?? {})}. Rutina asignada hoy: ${routineForToday ? JSON.stringify(routineForToday) : "no hay rutina guardada asignada hoy"}. Rutinas propias: ${JSON.stringify(routines)}. Pantalla: ${JSON.stringify(prefs?.visible ?? {})}
Rutina de hoy: ${s ? `${s.title}: ` + s.session_exercises.sort((a: any, b: any) => a.position - b.position).map((x: any) => `${x.exercise.name} ${x.sets.filter((set: any) => !set.is_warmup).length}/${x.target_sets} series, objetivo ${x.target_reps}x${x.target_weight_kg}kg`).join("; ") : "no hay ninguna cargada"}
Últimas series por ejercicio (sin calentamientos): ${JSON.stringify(Object.fromEntries(progressByExercise)) || "ninguna"}
Comidas de los últimos 30 días: ${JSON.stringify([...foodByDate.entries()].slice(0, 14).map(([date, totals]) => ({ date, ...totals }))) || "ninguna"}
Catálogo: ${catalog.map((c) => `${c.name} (${c.modality ?? "weights"}, ${c.equipment ?? "equipo"}${c.aliases?.length ? `; aliases: ${c.aliases.join("/")}` : ""})`).join(", ")}
- Si hay modalidades elegidas, priorizalas al recomendar ejercicios y evita proponer modalidades que no eligió.
- El peso en ejercicios de peso corporal suele ser 0 kg externo. No inventes cargas. Cardio se registra como actividad, no como levantamiento de kilos.`;

    const messages: any[] = [{ role: "system", content: system }, ...history];
    for (let i = 0; i < 5; i++) {
      const res = await fetch(p.url, { method: "POST", headers: { Authorization: `Bearer ${p.key}`, "Content-Type": "application/json" }, body: JSON.stringify({ model: p.model, max_tokens: 900, messages, tools: TOOLS }) });
      if (!res.ok) { console.error("llm", res.status, (await res.text()).slice(0, 400)); return json({ error: "llm_failed", changed }, 502); }
      const m = (await res.json()).choices[0].message;
      messages.push(m);
      if (!m.tool_calls?.length) return json({ reply: cleanUnsupportedFeel(String(m.content || "Listo.")), changed, finished });
      for (const c of m.tool_calls) {
        let out: unknown;
        try { out = await actions[c.function.name](JSON.parse(c.function.arguments || "{}")); }
        catch (e) { out = { error: (e as Error).message }; }
        if (blockedLogClarification) return json({ reply: blockedLogClarification, changed, finished });
        if (!out || typeof out !== "object" || !("error" in out)) changed = true;
        messages.push({ role: "tool", tool_call_id: c.id, content: JSON.stringify(out) });
      }
    }
    return json({ reply: "Me quedé a mitad de camino. Fijate cómo quedó la rutina y decime cómo seguimos.", changed, finished });
  } catch (e) { console.error(e); return json({ error: "internal" }, 500); }
});
