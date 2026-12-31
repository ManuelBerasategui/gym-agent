"use client";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import css from "./Sheet.module.css";

/** Panel que sube desde abajo. Se cierra con el botón, tocando afuera o con Atrás/Escape. */
export default function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = box.current; if (dialog && !dialog.open) dialog.showModal(); }, []);
  return <dialog ref={box} className={css.sheet} aria-label={title} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
    <div className={css.body}>
      <header><h2>{title}</h2><button type="button" onClick={() => box.current?.close()} aria-label="Cerrar">×</button></header>
      {children}
    </div>
  </dialog>;
}
