import { supabase } from "@/lib/supabase";
import { ensureAuth } from "@/lib/gym";
import { argDate } from "@/lib/schedule-model";
import type { MemberRow } from "@/lib/member-alerts";
import type { SentMessage } from "@/lib/offers";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Gym = { id: string; name: string; role: "member" | "staff" | "admin"; shares: boolean; opensAt: string; closesAt: string; closedDays: number[]; slotMinutes: number; capacity: number; inactiveDays: number };
export type GymMessage = { id: string; body: string; createdAt: string };
export type GymHome = { /** false: esta base todavía no tiene gimnasios. */ available: boolean; gym: Gym | null; messages: GymMessage[] };

const TZ = "America/Argentina/Buenos_Aires";
export const slotTime = (iso: string) => new Date(iso).toLocaleTimeString("es-AR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export function slotDay(iso: string): string {
  const date = argDate(new Date(iso));
  if (date === argDate()) return "hoy";
  if (date === argDate(new Date(Date.now() + 86400000))) return "mañana";
  return `el ${new Date(iso).toLocaleDateString("es-AR", { timeZone: TZ, weekday: "long", day: "numeric", month: "numeric" }).replace("-", "/")}`;
}
const check = <T,>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data; };

export async function getGymHome(): Promise<GymHome> {
  const uid = await ensureAuth();
  const { data, error } = await supabase.from("gym_members").select("role, share_training, gym:gyms(*)").eq("user_id", uid).limit(1);
  if (error) return { available: false, gym: null, messages: [] };
  const row = (data as any[])[0];
  if (!row) return { available: true, gym: null, messages: [] };
  const g = row.gym;
  const gym: Gym = { id: g.id, name: g.name, role: row.role, shares: row.share_training, opensAt: g.opens_at.slice(0, 5), closesAt: g.closes_at.slice(0, 5), closedDays: g.closed_days, slotMinutes: g.slot_minutes, capacity: g.capacity, inactiveDays: g.inactive_days };
  const messages = await supabase.from("gym_messages").select("id, body, created_at").eq("user_id", uid).is("read_at", null).order("created_at", { ascending: false }).limit(3);
  return { available: true, gym, messages: (check(messages) as any[]).map((m) => ({ id: m.id, body: m.body, createdAt: m.created_at })) };
}

export async function setShareTraining(gymId: string, share: boolean) { check(await supabase.rpc("set_share_training", { p_gym: gymId, p_share: share })); }
export async function markMessageRead(id: string) { check(await supabase.rpc("mark_gym_message_read", { p_id: id })); }

// ---------- Foto de perfil ----------

/** Recorta al centro y achica: el profe solo necesita reconocer la cara. */
async function squarePhoto(file: File): Promise<Blob> {
  const image = await createImageBitmap(file), side = Math.min(image.width, image.height), canvas = document.createElement("canvas");
  canvas.width = canvas.height = 320;
  canvas.getContext("2d")!.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 320, 320);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("No pude leer esa foto.")), "image/jpeg", 0.85));
}
export async function avatarUrls(paths: string[]): Promise<Map<string, string>> {
  if (!paths.length) return new Map();
  const { data } = await supabase.storage.from("avatars").createSignedUrls(paths, 3600);
  return new Map((data ?? []).filter((x) => x.path && x.signedUrl).map((x) => [x.path as string, x.signedUrl as string]));
}
/** null = sin foto; undefined = esta base todavía no guarda fotos. */
export async function getMyAvatar(): Promise<string | null | undefined> {
  const uid = await ensureAuth();
  const { data, error } = await supabase.from("user_prefs").select("avatar_path").eq("user_id", uid).maybeSingle();
  if (error) return undefined;
  const path = (data as any)?.avatar_path as string | null;
  return path ? (await avatarUrls([path])).get(path) ?? null : null;
}
export async function uploadAvatar(file: File): Promise<string | null | undefined> {
  const uid = await ensureAuth(), path = `${uid}/${crypto.randomUUID()}.jpg`;
  const previous = (check(await supabase.from("user_prefs").select("avatar_path").eq("user_id", uid).maybeSingle()) as any)?.avatar_path as string | null;
  const { error } = await supabase.storage.from("avatars").upload(path, await squarePhoto(file), { contentType: "image/jpeg" });
  if (error) throw new Error("No se pudo subir la foto.");
  check(await supabase.from("user_prefs").update({ avatar_path: path }).eq("user_id", uid));
  if (previous) await supabase.storage.from("avatars").remove([previous]);
  return getMyAvatar();
}

// ---------- Equipo del gimnasio ----------

export async function getMembers(gym: Gym): Promise<MemberRow[]> {
  const rows = check(await supabase.rpc("gym_staff_overview", { p_gym: gym.id })) as any[];
  const photos = await avatarUrls(rows.map((r) => r.avatar_path).filter(Boolean));
  return rows.map((r) => ({ userId: r.user_id, name: r.name, photo: photos.get(r.avatar_path) ?? null, shares: r.shares, joinedAt: r.joined_at, lastVisit: r.last_visit, visits30: r.visits_30, visitsPrev30: r.visits_prev_30,
    nextVisit: r.next_visit, stalled: r.stalled, improving: r.improving, following: r.following, lastMessageAt: r.last_message_at }));
}
export async function sendGymMessage(gymId: string, member: string, body: string) { check(await supabase.rpc("send_gym_message", { p_gym: gymId, p_member: member, p_body: body })); }
/** Lo último que mandó el gimnasio, para ver quién volvió. */
export async function getSentMessages(gymId: string, members: MemberRow[]): Promise<SentMessage[]> {
  const rows = check(await supabase.from("gym_messages").select("id, user_id, body, created_at, read_at").eq("gym_id", gymId).order("created_at", { ascending: false }).limit(100)) as any[];
  const names = new Map(members.map((m) => [m.userId, m.name]));
  return rows.map((r) => ({ id: r.id, userId: r.user_id, name: names.get(r.user_id) ?? "Ya no es socio", body: r.body, sentAt: r.created_at, read: Boolean(r.read_at) }));
}
export async function setFollowing(gymId: string, member: string, on: boolean) {
  const uid = await ensureAuth();
  check(on ? await supabase.from("gym_followups").upsert({ gym_id: gymId, staff_id: uid, member_id: member })
    : await supabase.from("gym_followups").delete().eq("gym_id", gymId).eq("staff_id", uid).eq("member_id", member));
}
export async function saveGymSettings(gymId: string, v: Pick<Gym, "opensAt" | "closesAt" | "capacity" | "inactiveDays" | "closedDays">) {
  check(await supabase.from("gyms").update({ opens_at: v.opensAt, closes_at: v.closesAt, capacity: v.capacity, inactive_days: v.inactiveDays, closed_days: v.closedDays }).eq("id", gymId));
}

