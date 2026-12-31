// deno-lint-ignore-file no-explicit-any
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { pickForDay, progressionFor, type Progression, type WorkDay } from "../_shared/progression.ts";

// Sigue trabajando después de responder: el descanso se avisa en el segundo justo, no en el próximo minuto.
declare const EdgeRuntime: { waitUntil(work: Promise<unknown>): void } | undefined;
const LOOP_MS = 56_000, POLL_MS = 3_000;
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const TEST_DELAY_MS = 5_000;

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const ROUTINES: Record<string, string> = { push: "Pecho, hombro y tríceps", pull: "Espalda y bíceps", legs: "Piernas", full: "Full body" };
const ACTIVITIES: Record<string, string> = { calisthenics: "calistenia", cardio: "cardio", bike_fixed: "bicicleta fija", bike_outdoor: "bicicleta al aire libre" };
// Los mismos ejercicios que arma la app en un día de calistenia: src/lib/plan.ts.
const CALISTHENICS = ["Flexiones de brazos", "Dominadas", "Elevación de piernas"];
type Item = { exerciseId: string; name: string; sets: number; reps: number };
type Prefs = { user_id: string; plan: any; activity_habits: any; training_overrides: any; training_extra_items: any };
const DEFAULTS: Record<string, string[]> = { calisthenics: CALISTHENICS, cardio: ["Correr"], bike_fixed: ["Bicicleta fija"], bike_outdoor: ["Bicicleta al aire libre"] };

/** Qué toca en una fecha: lo cambiado para ese día le gana a la costumbre, y la costumbre a la semana. Igual que dayPlan en la app. */
function planFor(pref: Prefs, date: string): { key?: string; activity?: string } | null {
  const over = pref.training_overrides ?? {}, day = DAY_KEYS[new Date(`${date}T12:00:00Z`).getUTCDay()];
  if (Object.hasOwn(over, date)) return over[date] ? { key: over[date].key, activity: over[date].activity } : null;
  const habit = (pref.activity_habits ?? {})[day], key = (pref.plan ?? {})[day];
  return habit ? { activity: habit.activity } : key ? { key } : null;
}

/** Qué subir ese día, con las mismas reglas que la app. Sin rutina guardada o sin historial, no propone nada. */
async function proposalsFor(db: any, pref: Prefs, plan: { key?: string; activity?: string }, date: string): Promise<Progression[]> {
  const userId = pref.user_id, extra = pref.training_extra_items ?? {};
  const chosen: Item[] = extra[date] ?? extra[DAY_KEYS[new Date(`${date}T12:00:00Z`).getUTCDay()]] ?? [];
  let items: Item[] = [];
  if (plan.key) {
    const { data } = await db.from("user_routines").select("items").eq("user_id", userId).eq("key", plan.key).maybeSingle();
    items = data?.items ?? [];
    if (items.length) items = [...items, ...chosen];
  } else if (plan.activity && chosen.length && !plan.activity.startsWith("bike")) items = chosen;
  else if (plan.activity && DEFAULTS[plan.activity]) {
    const { data } = await db.from("exercises").select("id,name,default_sets,default_reps").in("name", DEFAULTS[plan.activity]).is("owner", null);
    items = (data ?? []).map((e: any) => ({ exerciseId: e.id, name: e.name, sets: e.default_sets, reps: e.default_reps }));
  }
  if (!items.length) return [];
  const since = new Date(Date.parse(`${date}T12:00:00Z`) - 120 * 864e5).toISOString().slice(0, 10);
  const { data: rows, error } = await db.from("sessions")
    .select("session_date, session_exercises(exercise_id, exercise:exercises(modality, equipment), sets(reps, weight_kg, feel, is_warmup, is_estimated, duration_seconds, distance_km))")
    .eq("user_id", userId).gte("session_date", since).lt("session_date", date);
  if (error) { console.error("proposals_failed", error); return []; }
  const done = (rows ?? []).flatMap((s: any) => (s.session_exercises ?? []).map((e: any) => ({ date: s.session_date as string, ...e })));
  const found = items.flatMap((item) => {
    const mine = done.filter((e: any) => e.exercise_id === item.exerciseId);
    const days = new Map<string, WorkDay>();
    for (const e of mine) for (const s of e.sets ?? []) {
      if (s.is_warmup || s.is_estimated) continue;
      const d = days.get(e.date) ?? { date: e.date, sets: [] };
      d.sets.push({ reps: s.reps, weightKg: Number(s.weight_kg), feel: s.feel, seconds: s.duration_seconds, km: s.distance_km == null ? null : Number(s.distance_km) }); days.set(e.date, d);
    }
    const p = progressionFor({ exerciseId: item.exerciseId, name: item.name, modality: mine[0]?.exercise?.modality, equipment: mine[0]?.exercise?.equipment, sets: item.sets, reps: item.reps, days: [...days.values()] });
    return p ? [p] : [];
  });
  // Lo que ya se le ofreció queda anotado en su cuenta: así el aviso no insiste ni propone de más.
  const { data: account } = await db.auth.admin.getUserById(userId);
  return pickForDay(found, account?.user?.user_metadata?.coach_tips ?? {}, date);
}

/** El aviso del entrenamiento de ese día. null = descansa. */
async function dailyMessage(db: any, pref: Prefs, date: string): Promise<Record<string, string> | null> {
  const plan = planFor(pref, date);
  if (!plan) return null;
  const proposals = await proposalsFor(db, pref, plan, date).catch(() => []);
  if (proposals.length) return { title: proposals.length === 1 ? "Hoy podés mejorar en algo" : `Hoy podés mejorar en ${proposals.length} cosas`, body: proposals[0].message, url: "/?page=proposals", tag: "hoy" };
  const what = plan.key ? ROUTINES[plan.key]?.toLowerCase() : ACTIVITIES[plan.activity ?? ""];
  return { title: what ? `Hoy toca ${what}` : "Hoy toca entrenar", body: "Abrí la app y hablá con tu coach.", url: "/", tag: "hoy" };
}

/** Aviso de prueba: lo pide el usuario desde su perfil y va solo a SUS celulares. Responde qué dijo Apple o Google. */
async function testPush(req: Request) {
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY"), privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!publicKey || !privateKey) return json({ error: "push_not_configured" }, 503);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: { user } } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer /i, ""));
  if (!user) return json({ error: "unauthorized" }, 401);
  const { data: subs, error } = await db.from("push_subscriptions").select("id,subscription").eq("user_id", user.id);
  if (error) { console.error("test_push_query_failed", error); return json({ error: "query_failed" }, 500); }
  // ?test=daily manda el aviso del entrenamiento de esa fecha, como si fuera la hora elegida.
  const params = new URL(req.url).searchParams, date = params.get("date") ?? "";
  let payload: Record<string, string> = { title: "Los avisos funcionan", body: "Así te voy a avisar cuando termine el descanso.", url: "/", tag: "prueba" };
  if (params.get("test") === "daily") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return json({ error: "bad_date" }, 400);
    const { data: pref, error: prefError } = await db.from("user_prefs").select("user_id,plan,activity_habits,training_overrides,training_extra_items").eq("user_id", user.id).maybeSingle();
    if (prefError) { console.error("test_daily_failed", prefError); return json({ error: "query_failed" }, 500); }
    payload = (pref && await dailyMessage(db, pref, date)) ?? { title: "Hoy descansás", body: "En un día de descanso este aviso no sale. Lo ves porque es una prueba.", url: "/", tag: "hoy" };
  }
  webpush.setVapidDetails("mailto:soporte@gym-agent.app", publicKey, privateKey);
  const work = (async () => {
    // Unos segundos para que alcance a bloquear la pantalla.
    await new Promise((resolve) => setTimeout(resolve, TEST_DELAY_MS));
    let sent = 0; const failed: number[] = [];
    for (const sub of subs ?? []) {
      try { await webpush.sendNotification(sub.subscription, JSON.stringify(payload), { TTL: 120, urgency: "high" }); sent++; }
      catch (cause) {
        const status = (cause as { statusCode?: number }).statusCode ?? 0;
        failed.push(status);
        console.error("test_push_failed", status, (cause as { body?: string }).body ?? "");
        if (status === 404 || status === 410) await db.from("push_subscriptions").delete().eq("id", sub.id);
      }
    }
    return { devices: subs?.length ?? 0, sent, failed };
  })();
  // Si bloquea el celular se corta la conexión, pero el aviso sale igual.
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work);
  return json(await work);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (new URL(req.url).searchParams.has("test") && req.method === "POST") return testPush(req);
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const cronSecret = Deno.env.get("PUSH_CRON_SECRET");
  if (!cronSecret || req.headers.get("authorization") !== `Bearer ${cronSecret}`) return json({ error: "unauthorized" }, 401);

  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!publicKey || !privateKey) return json({ error: "push_not_configured" }, 503);
  webpush.setVapidDetails("mailto:soporte@gym-agent.app", publicKey, privateKey);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const now = new Date();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(now);

  const [prefsResult, subscriptionsResult] = await Promise.all([
    db.from("user_prefs").select("user_id,notifications_enabled,notify_time,plan,activity_habits,training_overrides,training_extra_items"),
    db.from("push_subscriptions").select("id,user_id,endpoint,subscription"),
  ]);
  if (prefsResult.error || subscriptionsResult.error) {
    console.error("push_worker_query_failed", prefsResult.error, subscriptionsResult.error);
    return json({ error: "query_failed" }, 500);
  }

  const subsByUser = new Map<string, Array<{ id: string; endpoint: string; subscription: unknown }>>();
  for (const sub of subscriptionsResult.data ?? []) subsByUser.set(sub.user_id, [...(subsByUser.get(sub.user_id) ?? []), sub]);
  let sent = 0;
  const send = async (userId: string, payload: Record<string, string>, options: Record<string, unknown> = { TTL: 3600 }) => {
    const subs = subsByUser.get(userId) ?? [];
    for (const sub of subs) {
      try { await webpush.sendNotification(sub.subscription, JSON.stringify(payload), options); sent++; }
      catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) await db.from("push_subscriptions").delete().eq("id", sub.id);
        else console.error("push_delivery_failed", status ?? "unknown");
      }
    }
  };

  let timers = 0;
  const sendTimers = async () => {
    const { data, error } = await db.from("rest_timer_notifications").select("user_id,session_id,due_at").lte("due_at", new Date().toISOString());
    if (error) { console.error("rest_timers_failed", error); return; }
    for (const timer of data ?? []) {
      // Se borra antes de avisar: si otra vuelta lo tomó, o el usuario cambió el descanso, no sale dos veces.
      const { data: taken } = await db.from("rest_timer_notifications").delete()
        .eq("user_id", timer.user_id).eq("session_id", timer.session_id).eq("due_at", timer.due_at).select("user_id");
      if (!taken?.length) continue;
      timers++;
      // Pasados unos minutos ya no sirve: no se manda tarde.
      if (Date.now() - new Date(timer.due_at).getTime() < 180_000)
        await send(timer.user_id, { title: "Descanso terminado", body: "Te toca la próxima serie.", url: "/?page=training", tag: "descanso" }, { TTL: 120, urgency: "high" });
    }
  };
  await sendTimers();
  // Solo si hay alguien entrenando con avisos activos se queda mirando el reloj hasta la próxima vuelta.
  const ids = [...subsByUser.keys()];
  const { data: training } = ids.length ? await db.from("sessions").select("id").in("user_id", ids).eq("status", "active")
    .gte("started_at", new Date(now.getTime() - 5 * 3600_000).toISOString()).limit(1) : { data: [] };
  const watch = async () => {
    while (Date.now() - now.getTime() < LOOP_MS) {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      await sendTimers();
    }
  };
  if (training?.length && typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(watch());

  const nowTime = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  for (const pref of prefsResult.data ?? []) {
    if (!pref.notifications_enabled || pref.notify_time?.slice(0, 5) !== nowTime || !planFor(pref, today)) continue;
    const { data: claim, error } = await db.from("push_notification_deliveries")
      .insert({ user_id: pref.user_id, delivery_key: `daily:${today}` }).select("id").maybeSingle();
    if (error?.code === "23505") continue;
    if (error) { console.error("daily_push_claim_failed", error); continue; }
    if (!claim || !subsByUser.has(pref.user_id)) continue;
    const message = await dailyMessage(db, pref, today);
    if (message) await send(pref.user_id, message);
  }

  // Gimnasio: mensajes del equipo, recordatorio de turno, "avisame cuando venga" y resumen diario para profes.
  const claim = async (userId: string, key: string) => {
    const { data, error } = await db.from("push_notification_deliveries").insert({ user_id: userId, delivery_key: key }).select("id").maybeSingle();
    if (error && error.code !== "23505") console.error("gym_push_claim_failed", error);
    return Boolean(data);
  };
  const { data: messages, error: messagesError } = await db.from("gym_messages").select("id,user_id,body,gym:gyms(name)").is("pushed_at", null).order("created_at").limit(200);
  if (messagesError) console.error("gym_messages_failed", messagesError);
  for (const m of messages ?? []) {
    // Se marca antes de enviar: preferimos perder un aviso a repetirlo. El mensaje igual queda en la app.
    const { data: taken } = await db.from("gym_messages").update({ pushed_at: now.toISOString() }).eq("id", m.id).is("pushed_at", null).select("id");
    if (taken?.length) await send(m.user_id, { title: (m.gym as unknown as { name: string })?.name ?? "Tu gimnasio", body: m.body, url: "/", tag: `mensaje-${m.id}` });
  }

  const soon = new Date(now.getTime() + 60 * 60000);
  const { data: visits, error: visitsError } = await db.from("gym_reservations").select("id,gym_id,user_id,starts_at").eq("status", "booked").gt("starts_at", now.toISOString()).lte("starts_at", soon.toISOString());
  if (visitsError) console.error("gym_visits_failed", visitsError);
  const time = (iso: string) => new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
  if (visits?.length) {
    const ids = [...new Set(visits.map((v) => v.user_id))];
    const [{ data: followups }, { data: names }] = await Promise.all([
      db.from("gym_followups").select("gym_id,staff_id,member_id").in("member_id", ids),
      db.from("user_prefs").select("user_id,display_name").in("user_id", ids),
    ]);
    const nameOf = new Map((names ?? []).map((n) => [n.user_id, n.display_name?.trim() || "Un socio"]));
    for (const v of visits) {
      if (await claim(v.user_id, `turno:${v.id}`)) await send(v.user_id, { title: `Tu turno es a las ${time(v.starts_at)}`, body: "Te esperamos. Si no podés venir, cancelalo así otro usa el lugar.", url: "/", tag: `turno-${v.id}` });
      for (const f of followups ?? []) if (f.gym_id === v.gym_id && f.member_id === v.user_id && await claim(f.staff_id, `viene:${v.id}`))
        await send(f.staff_id, { title: `${nameOf.get(v.user_id)} viene a las ${time(v.starts_at)}`, body: "Me pediste que te avise para acercarte.", url: "/?page=gym", tag: `viene-${v.id}` });
    }
  }

  // Una vez por semana, los lunes: todos los días la misma lista deja de leerse.
  if (nowTime === "09:00" && new Date(`${today}T12:00:00Z`).getUTCDay() === 1) {
    const { data: gyms } = await db.from("gyms").select("id");
    for (const g of gyms ?? []) {
      const { data: absent, error: absentError } = await db.rpc("gym_absent_names", { p_gym: g.id });
      if (absentError) console.error("gym_absent_failed", absentError);
      if (!absent?.length) continue;
      const { data: staff } = await db.from("gym_members").select("user_id,role").eq("gym_id", g.id).neq("role", "member");
      const who = `${absent.slice(0, 3).join(", ")}${absent.length > 3 ? ` y ${absent.length - 3} más` : ""}.`;
      for (const s of staff ?? []) if (await claim(s.user_id, `socios:${today}`)) await send(s.user_id, { title: absent.length === 1 ? "Un socio hace días que no viene" : `${absent.length} socios hace días que no vienen`, body: `${who} ${s.role === "admin" ? "Mandales una oferta para que vuelvan." : "Mandales un mensaje desde el panel."}`, url: "/?page=gym", tag: "socios" });
    }
  }

  return json({ sent, timers, date: today });
});
