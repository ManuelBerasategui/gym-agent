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

  if (nowTime === "09:00") {
    const { data: gyms } = await db.from("gyms").select("id");
    for (const g of gyms ?? []) {
      const { data: absent } = await db.rpc("gym_absent_names", { p_gym: g.id });
      if (!absent?.length) continue;
      const { data: staff } = await db.from("gym_members").select("user_id").eq("gym_id", g.id).neq("role", "member");
      const body = `${absent.slice(0, 3).join(", ")}${absent.length > 3 ? ` y ${absent.length - 3} más` : ""}. Mandales un mensaje desde el panel.`;
      for (const s of staff ?? []) if (await claim(s.user_id, `socios:${today}`)) await send(s.user_id, { title: absent.length === 1 ? "Un socio hace días que no viene" : `${absent.length} socios hace días que no vienen`, body, url: "/?page=gym", tag: "socios" });
    }
  }

  return json({ sent, timers: timersResult.data?.length ?? 0, date: today });
});
