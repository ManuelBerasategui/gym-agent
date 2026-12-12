import { supabase } from "@/lib/supabase";
import { ensureAuth } from "@/lib/gym";
import { getRoutines } from "@/lib/routines";
import type { CoachProposal, ProposalKind, Routine, RoutineItem, TemplateKey } from "@/types/gym";

/* eslint-disable @typescript-eslint/no-explicit-any */

const DISMISS_DAYS = 21; // una propuesta descartada no vuelve por 3 semanas

type Seen = { date: string; weight: number; reps: number; targetReps: number };

/** Por ejercicio: la mejor serie de cada día que lo hizo, del más nuevo al más viejo. */
async function historyByExercise(): Promise<Map<string, Seen[]>> {
  const { data, error } = await supabase.from("sets")
    .select("reps, weight_kg, session_exercises!inner(exercise_id, target_reps, sessions!inner(session_date))")
    .order("created_at", { ascending: false }).limit(1000);
  if (error) throw new Error(error.message);
  const map = new Map<string, Map<string, Seen>>();
  for (const row of (data ?? []) as any[]) {
    const se = row.session_exercises, date = se.sessions.session_date;
    const byDay = map.get(se.exercise_id) ?? new Map<string, Seen>();
    const cur = byDay.get(date), w = Number(row.weight_kg);
    if (!cur || w > cur.weight || (w === cur.weight && row.reps > cur.reps)) byDay.set(date, { date, weight: w, reps: row.reps, targetReps: se.target_reps });
    map.set(se.exercise_id, byDay);
  }
  return new Map([...map].map(([id, d]) => [id, [...d.values()].sort((a, b) => b.date.localeCompare(a.date))]));
}

const kg = (n: number) => String(n).replace(".", ",");

/** Busca una mejora para proponer. No guarda nada. */
async function findCandidate(routines: Routine[], skip: Set<string>): Promise<Omit<CoachProposal, "id"> | null> {
  const hist = await historyByExercise();
  const { data: exs } = await supabase.from("exercises").select("id, name, swap_group");
  const alt = (item: RoutineItem, routine: Routine) => {
    const me = (exs ?? []).find((e: any) => e.id === item.exerciseId);
    return (exs ?? []).find((e: any) => me && e.swap_group === me.swap_group && e.id !== me.id && !routine.items.some((i) => i.exerciseId === e.id));
  };
  for (const r of routines.filter((x) => x.custom || x.days.length)) {
    for (const it of r.items) {
      const h = hist.get(it.exerciseId) ?? [];
      const base = { routineKey: r.key, exerciseId: it.exerciseId, exerciseName: it.name };
      // 1. Trabado: 3 veces seguidas con el mismo peso sin llegar a las repes.
      if (h.length >= 3 && h.slice(0, 3).every((s) => s.weight === h[0].weight && s.reps < it.reps)) {
        const a = alt(it, r);
        if (a && !skip.has(`swap:${it.exerciseId}`))
          return { ...base, kind: "swap", toExerciseId: a.id, toExerciseName: a.name,
            message: `En ${it.name} venís trabado en ${kg(h[0].weight)} kg hace 3 entrenamientos. ¿Probamos ${a.name} un par de semanas? Cambiar el estímulo suele destrabar.` };
      }
      // 2. Le sobra: 2 veces seguidas pasó las repes con el mismo peso.
      if (h.length >= 2 && h.slice(0, 2).every((s) => s.reps >= it.reps + 2) && it.sets < 5 && !skip.has(`add_set:${it.exerciseId}`))
        return { ...base, kind: "add_set", message: `${it.name} te está saliendo cómodo: pasaste las ${it.reps} repes dos veces. ¿Le sumamos una serie? Quedaría ${it.sets + 1}×${it.reps}.` };
      // 3. Mucho tiempo igual: 8 o más entrenamientos con el mismo ejercicio.
      if (h.length >= 8) {
        const a = alt(it, r);
        if (a && !skip.has(`rotate:${it.exerciseId}`))
          return { ...base, kind: "rotate", toExerciseId: a.id, toExerciseName: a.name,
            message: `Hace ${h.length} entrenamientos que hacés ${it.name}. ¿Lo rotamos por ${a.name} un tiempo? Trabaja lo mismo desde otro ángulo.` };
      }
    }
  }
  return null;
}

const toProposal = (row: any, names: Map<string, string>): CoachProposal => ({
  id: row.id, kind: row.kind, routineKey: row.routine_key, exerciseId: row.exercise_id, exerciseName: names.get(row.exercise_id) ?? "",
  toExerciseId: row.to_exercise_id ?? undefined, toExerciseName: row.to_exercise_id ? names.get(row.to_exercise_id) : undefined, message: row.message,
});

/**
 * La propuesta pendiente del coach, o una nueva si hay algo para mejorar. null si no hay nada.
 * Nunca cambia la rutina: eso pasa solo con acceptProposal.
 */
export async function getProposal(): Promise<CoachProposal | null> {
  const uid = await ensureAuth();
  const since = new Date(Date.now() - DISMISS_DAYS * 864e5).toISOString();
  const [{ data: rows }, { data: exs }] = await Promise.all([
    supabase.from("coach_proposals").select("*").eq("user_id", uid).or(`status.eq.pending,decided_at.gte.${since}`).order("created_at", { ascending: false }),
    supabase.from("exercises").select("id, name"),
  ]);
  const names = new Map((exs ?? []).map((e: any) => [e.id, e.name]));
  const pending = (rows ?? []).find((r: any) => r.status === "pending");
  if (pending) return toProposal(pending, names);
  const skip = new Set((rows ?? []).map((r: any) => `${r.kind}:${r.exercise_id}`));
  const cand = await findCandidate(await getRoutines(), skip);
  if (!cand) return null;
  const { data, error } = await supabase.from("coach_proposals").insert({
    user_id: uid, kind: cand.kind, routine_key: cand.routineKey, exercise_id: cand.exerciseId, to_exercise_id: cand.toExerciseId ?? null, message: cand.message,
  }).select().single();
  if (error) { // otra pestaña la creó al mismo tiempo
    const { data: again } = await supabase.from("coach_proposals").select("*").eq("user_id", uid).eq("status", "pending").maybeSingle();
    return again ? toProposal(again, names) : null;
  }
  return toProposal(data, names);
}

/** Aplica la propuesta a la rutina guardada y devuelve el texto de confirmación. */
export async function acceptProposal(p: CoachProposal): Promise<string> {
  const uid = await ensureAuth();
  const routines = await getRoutines();
  const r = routines.find((x) => x.key === p.routineKey);
  if (!r) throw new Error("No encontré la rutina.");
  const items = r.items.map((it) => {
    if (it.exerciseId !== p.exerciseId) return it;
    if (p.kind === "add_set") return { ...it, sets: it.sets + 1 };
    if (p.kind === "add_reps") return { ...it, reps: it.reps + 2 };
    return { exerciseId: p.toExerciseId!, name: p.toExerciseName!, sets: it.sets, reps: it.reps, weightKg: null };
  });
  const { error } = await supabase.from("user_routines").upsert({ user_id: uid, key: r.key, title: r.title, items, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  await supabase.from("coach_proposals").update({ status: "accepted", decided_at: new Date().toISOString() }).eq("id", p.id);
  return p.kind === "add_set" ? `Listo, ${p.exerciseName} queda en ${items.find((i) => i.exerciseId === p.exerciseId)?.sets} series.`
    : `Listo, cambié ${p.exerciseName} por ${p.toExerciseName} en tu rutina. Contame con cuánto peso lo hacés la primera vez.`;
}

/** Descarta la propuesta. No se vuelve a proponer lo mismo por 3 semanas. */
export async function dismissProposal(id: string): Promise<void> {
  await supabase.from("coach_proposals").update({ status: "dismissed", decided_at: new Date().toISOString() }).eq("id", id);
}

export type { ProposalKind, TemplateKey };
