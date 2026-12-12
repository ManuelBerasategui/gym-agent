import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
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
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "America/Argentina/Buenos_Aires" }).format(now).toLowerCase();
  const dayKey: Record<string, string> = { sun: "sun", mon: "mon", tue: "tue", wed: "wed", thu: "thu", fri: "fri", sat: "sat" };
  const day = dayKey[weekday];

  const [timersResult, prefsResult, subscriptionsResult] = await Promise.all([
    db.from("rest_timer_notifications").select("user_id,session_id,due_at").lte("due_at", now.toISOString()),
    db.from("user_prefs").select("user_id,notifications_enabled,notify_time,plan"),
    db.from("push_subscriptions").select("id,user_id,endpoint,subscription"),
  ]);
  if (timersResult.error || prefsResult.error || subscriptionsResult.error) {
    console.error("push_worker_query_failed", timersResult.error, prefsResult.error, subscriptionsResult.error);
    return json({ error: "query_failed" }, 500);
  }

  const subsByUser = new Map<string, Array<{ id: string; endpoint: string; subscription: unknown }>>();
  for (const sub of subscriptionsResult.data ?? []) subsByUser.set(sub.user_id, [...(subsByUser.get(sub.user_id) ?? []), sub]);
  let sent = 0;
  const send = async (userId: string, payload: Record<string, string>) => {
    const subs = subsByUser.get(userId) ?? [];
    for (const sub of subs) {
      try { await webpush.sendNotification(sub.subscription, JSON.stringify(payload), { TTL: 3600 }); sent++; }
      catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) await db.from("push_subscriptions").delete().eq("id", sub.id);
        else console.error("push_delivery_failed", status ?? "unknown");
      }
    }
  };

  for (const timer of timersResult.data ?? []) {
    await send(timer.user_id, { title: "Descanso terminado", body: "Cuando estés, seguí con tu próxima serie.", url: "/?page=training" });
    await db.from("rest_timer_notifications").delete().eq("user_id", timer.user_id).eq("session_id", timer.session_id);
  }

  const nowTime = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  for (const pref of prefsResult.data ?? []) {
    if (!pref.notifications_enabled || pref.notify_time?.slice(0, 5) !== nowTime || !(pref.plan ?? {})[day]) continue;
    const { data: claim, error } = await db.from("push_notification_deliveries")
      .insert({ user_id: pref.user_id, delivery_key: `daily:${today}` }).select("id").maybeSingle();
    if (error?.code === "23505") continue;
    if (error) { console.error("daily_push_claim_failed", error); continue; }
    if (claim) await send(pref.user_id, { title: "Hoy toca entrenar", body: "Tu rutina está lista. Abrí Gym Agent y hablá con tu coach.", url: "/" });
  }

  return json({ sent, timers: timersResult.data?.length ?? 0, date: today });
});
