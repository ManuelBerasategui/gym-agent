"use client";
import { useEffect, useState } from "react";
import CoachChat from "@/components/CoachChat";
import { bootAgent } from "@/lib/agent";
import type { AgentBoot, Session } from "@/types/gym";

export default function AgentLab() {
  const [boot, setBoot] = useState<AgentBoot | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { bootAgent().then((b) => { setBoot(b); setSession(b.session); }).catch((e) => setError(e.message)); }, []);
  return <main style={{ height: "100dvh", maxWidth: 480, margin: "0 auto", background: "#0d0f11", color: "#fff" }}>
    {error || (boot ? <CoachChat boot={boot} session={session} onSession={setSession} /> : "Cargando…")}
  </main>;
}
