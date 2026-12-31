// A quién conviene hablarle y por qué. Reglas simples y explicables; el mensaje lo decide y lo manda el profe.
export type MemberRow = {
  userId: string; name: string; photo: string | null; shares: boolean; joinedAt: string; lastVisit: string | null; visits30: number; visitsPrev30: number;
  nextVisit: string | null; stalled: string[]; improving: number; following: boolean; lastMessageAt: string | null;
};
export type MemberAlert = { kind: "absent" | "stalled" | "dropping" | "ok"; reason: string; /** Texto propuesto, editable antes de mandar. */ draft: string };

const days = (from: string, today: string) => Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${from.slice(0, 10)}T12:00:00Z`)) / 86400000);

/** "12 días", "2 meses". */
export const awayFor = (n: number) => n < 60 ? `${n} días` : `${Math.floor(n / 30)} meses`;

export function memberAlert(m: MemberRow, today: string, inactiveDays: number, gymName: string): MemberAlert {
  const first = m.name === "Sin nombre" ? "" : ` ${m.name.split(" ")[0]}`;
  const away = days(m.lastVisit ?? m.joinedAt, today);
  if (away >= inactiveDays && !m.nextVisit) return {
    kind: "absent", reason: m.lastVisit ? `No viene hace ${awayFor(away)}` : `Se unió hace ${awayFor(away)} y todavía no vino`,
    draft: `Hola${first}, hace unos días que no te vemos por ${gymName}. ¿Querés que te reservemos un horario esta semana?`,
  };
  const list = m.stalled.slice(0, 2).join(" y ");
  if (m.stalled.length && m.stalled.length > m.improving) return {
    kind: "stalled", reason: `Sin mejorar en ${list}${m.stalled.length > 2 ? ` y ${m.stalled.length - 2} más` : ""}`,
    draft: `Hola${first}, la próxima que vengas acercate y le damos una vuelta a ${list}. Seguro lo destrabamos.`,
  };
  if (m.visitsPrev30 >= 4 && m.visits30 <= m.visitsPrev30 / 2) return {
    kind: "dropping", reason: `Vino ${m.visits30} ${m.visits30 === 1 ? "vez" : "veces"} este mes; el anterior, ${m.visitsPrev30}`,
    draft: `Hola${first}, ¿todo bien? Si te complican los horarios, decinos y buscamos uno que te quede cómodo.`,
  };
  return { kind: "ok", reason: m.improving ? `Mejorando en ${m.improving} ${m.improving === 1 ? "ejercicio" : "ejercicios"}` : m.shares ? `${m.visits30} ${m.visits30 === 1 ? "visita" : "visitas"} este mes` : "No comparte su entrenamiento", draft: `Hola${first}, ` };
}
const ORDER = { absent: 0, stalled: 1, dropping: 2, ok: 3 };
const since = (m: MemberRow) => (m.lastVisit ?? m.joinedAt).slice(0, 10);
export const byUrgency = <T extends { alert: MemberAlert; member: MemberRow }>(a: T, b: T) => ORDER[a.alert.kind] - ORDER[b.alert.kind]
  // Primero quien hace más que no viene.
  || (a.alert.kind === "absent" ? since(a.member).localeCompare(since(b.member)) : 0) || a.member.name.localeCompare(b.member.name, "es");
