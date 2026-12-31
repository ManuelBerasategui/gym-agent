// Gimnasio inventado para mostrar el panel del dueño desde la cuenta de pruebas. Vive en la pantalla: no guarda ni manda nada.
import type { Gym } from "@/lib/gyms";
import type { MemberRow } from "@/lib/member-alerts";
import type { SentMessage } from "@/lib/offers";
import { offerText } from "@/lib/offers";
import { shiftDate } from "@/lib/schedule-model";

export function demoGym(today: string): { gym: Gym; members: MemberRow[]; sent: SentMessage[] } {
  const gym: Gym = { id: "demo", name: "Training Center", role: "admin", shares: false, opensAt: "07:00", closesAt: "22:00", closedDays: [0], slotMinutes: 60, capacity: 20, inactiveDays: 10 };
  const at = (days: number) => `${shiftDate(today, days)}T15:00:00Z`;
  const m = (n: number, name: string, last: number, visits30: number, visitsPrev30: number, more: Partial<MemberRow> = {}): MemberRow => ({ userId: `demo-${n}`, name, photo: null, shares: true, joinedAt: at(-300), lastVisit: shiftDate(today, -last), visits30, visitsPrev30, nextVisit: null, stalled: [], improving: 2, following: false, lastMessageAt: null, ...more });
  const members = [
    m(1, "Juan Pérez", 62, 0, 0), m(2, "Lucía Gómez", 34, 0, 9), m(3, "Martín Díaz", 21, 2, 11), m(4, "Sofía Ruiz", 13, 5, 10),
    m(5, "Carla Méndez", 48, 0, 4, { lastMessageAt: at(-6) }), m(6, "Pablo Torres", 3, 2, 12, { lastMessageAt: at(-12) }),
    m(7, "Ana Paz", 2, 4, 10), m(8, "Diego Sosa", 1, 12, 11, { stalled: ["Press banca"], improving: 0 }), m(9, "Valentina Ríos", 1, 14, 12), m(10, "Nicolás Vega", 0, 10, 9),
  ];
  const sent = [[5, -6, true], [6, -12, true]].map(([n, days, read]) => { const who = members[Number(n) - 1]; return { id: `demo-m${n}`, userId: who.userId, name: who.name, body: offerText(who.name, gym.name, 20, 15, shiftDate(today, Number(days))), sentAt: at(Number(days)), read: Boolean(read) }; });
  return { gym, members, sent };
}
