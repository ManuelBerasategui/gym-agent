import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return json({ error: "Método no permitido." }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const developerEmail = Deno.env.get("DEVELOPER_EMAIL")?.trim().toLowerCase();
    const authorization = request.headers.get("Authorization") ?? "";
    if (!url || !anonKey || !serviceKey || !developerEmail) return json({ error: "La herramienta de reinicio no está configurada." }, 503);
    const accessToken = authorization.replace(/^Bearer\s+/i, "");
    if (!accessToken) return json({ error: "No autorizado." }, 401);

    const authClient = createClient(url, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: { user }, error: authError } = await authClient.auth.getUser(accessToken);
    if (authError || !user || user.email?.toLowerCase() !== developerEmail) return json({ error: "No autorizado." }, 403);

    const body = await request.json().catch(() => ({}));
    if (body.action === "check") return json({ developer: true });
    if (body.action !== "reset") return json({ error: "Acción inválida." }, 400);

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    while (true) {
      const { data: files, error } = await admin.storage.from("food-photos").list(user.id, { limit: 1000, offset: 0 });
      if (error) throw new Error(`No se pudieron revisar las fotos: ${error.message}`);
      if (!files?.length) break;
      const paths = files.filter((file) => file.name).map((file) => `${user.id}/${file.name}`);
      if (paths.length) {
        const { error: removeError } = await admin.storage.from("food-photos").remove(paths);
        if (removeError) throw new Error(`No se pudieron borrar las fotos: ${removeError.message}`);
      }
      if (files.length < 1000) break;
    }

    const deletions: Array<[string, PromiseLike<{ error: { message: string } | null }>]> = [
      ["sesiones", admin.from("sessions").delete().eq("user_id", user.id)],
      ["rutinas", admin.from("user_routines").delete().eq("user_id", user.id)],
      ["propuestas", admin.from("coach_proposals").delete().eq("user_id", user.id)],
      ["comidas", admin.from("food_meals").delete().eq("user_id", user.id)],
      ["avisos de descanso", admin.from("rest_timer_notifications").delete().eq("user_id", user.id)],
      ["suscripciones de avisos", admin.from("push_subscriptions").delete().eq("user_id", user.id)],
      ["historial de avisos", admin.from("push_notification_deliveries").delete().eq("user_id", user.id)],
      ["ejercicios propios", admin.from("exercises").delete().eq("owner", user.id)],
      ["perfil", admin.from("user_prefs").delete().eq("user_id", user.id)],
    ];
    for (const [label, operation] of deletions) {
      const { error } = await operation;
      if (error) throw new Error(`No se pudieron borrar ${label}: ${error.message}`);
    }
    const { error: metadataError } = await admin.auth.admin.updateUserById(user.id, { user_metadata: {} });
    if (metadataError) throw new Error(`No se pudieron reiniciar los datos personales: ${metadataError.message}`);
    return json({ ok: true });
  } catch (error) {
    console.error("developer reset failed", error);
    return json({ error: error instanceof Error ? error.message : "No se pudo completar el reinicio." }, 500);
  }
});
