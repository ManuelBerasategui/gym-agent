"use client";

import { useEffect, useState } from "react";
import { getGymHome, getMyAvatar, setShareTraining, uploadAvatar, type Gym } from "@/lib/gyms";
import css from "./Gym.module.css";

/** Foto y permiso para el gimnasio, dentro del perfil. */
export default function ProfileGym({ name }: { name: string | null }) {
  const [photo, setPhoto] = useState<string | null | undefined>(undefined);
  const [gym, setGym] = useState<Gym | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => { void getMyAvatar().then(setPhoto).catch(() => undefined); void getGymHome().then((h) => setGym(h.gym)).catch(() => undefined); }, []);
  if (photo === undefined) return null;
  return <div className={css.profile}>
    <label className={css.photo}>
      {/* eslint-disable-next-line @next/next/no-img-element -- enlace firmado y temporal */}
      {photo ? <img src={photo} alt="Tu foto" /> : <span className={css.initial}>{name?.[0]?.toUpperCase() ?? "+"}</span>}
      <span><strong>{photo ? "Cambiar foto" : "Agregar foto"}</strong><small>Para que los profes te reconozcan.</small></span>
      <input type="file" accept="image/*" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (!file) return; setNotice("Subiendo…"); uploadAvatar(file).then((url) => { setPhoto(url); setNotice(""); }, (x) => setNotice(x instanceof Error ? x.message : "No se pudo subir la foto.")); }} />
    </label>
    {gym?.role === "member" && <label className={css.share}><input type="checkbox" checked={gym.shares} onChange={(e) => { const shares = e.target.checked; setGym({ ...gym, shares }); setShareTraining(gym.id, shares).catch(() => { setGym({ ...gym, shares: !shares }); setNotice("No se pudo guardar."); }); }} /><span>Los profes de {gym.name} pueden ver mis entrenamientos</span></label>}
    {notice && <p className={css.muted} role="status">{notice}</p>}
  </div>;
}
