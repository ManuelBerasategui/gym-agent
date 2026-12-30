"use client";

import { useEffect, useRef } from "react";
import css from "./ExerciseVideo.module.css";

/** Cómo se hace el ejercicio, en unos segundos y en bucle. */
export default function ExerciseVideo({ name, clip, onClose }: { name: string; clip: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const el = dialog.current; el?.showModal(); return () => el?.close(); }, []);
  return <dialog ref={dialog} className={css.dialog} aria-label={`Cómo se hace ${name}`} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className={css.body}>
      <header><h2>{name}</h2><button onClick={onClose} aria-label="Cerrar video">×</button></header>
      <div className={css.frame}><iframe src={`https://www.youtube-nocookie.com/embed/${clip}?autoplay=1&mute=1&loop=1&playlist=${clip}&playsinline=1&rel=0`} title={`Demostración de ${name}`} allow="autoplay; encrypted-media" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" /></div>
      <a href={`https://www.youtube.com/watch?v=${clip}`} target="_blank" rel="noreferrer">Abrir en YouTube</a>
    </div>
  </dialog>;
}
