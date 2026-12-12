"use client";

import type { ReactNode } from "react";
import css from "./Structure.module.css";

export type AppPage = "today" | "calendar" | "coach" | "food" | "history" | "preferences" | "training";
export type Features = { coach: boolean; food: boolean; calendar: boolean; history: boolean };

/** Lee qué secciones quiere usar. Lo que no está guardado cuenta como activado. */
export function featuresOf(visible?: Record<string, boolean>): Features {
  return { coach: visible?.coach !== false, food: visible?.food !== false, calendar: visible?.calendar !== false, history: visible?.history !== false };
}

/** Encabezado de todas las pantallas: título a la izquierda, perfil a la derecha. */
export function TopBar({ title, name, onProfile, onBack }: { title?: ReactNode; name?: string | null; onProfile: () => void; onBack?: () => void }) {
  return <header className={`app-header ${css.topBar}`}>
    {onBack ? <button className={css.back} onClick={onBack} aria-label="Volver">‹</button> : null}
    <div className={css.topTitle}>{title ?? <span className="wordmark">GYM<span>AGENT</span></span>}</div>
    <button className={css.avatar} onClick={onProfile} aria-label="Perfil y preferencias" data-tour="profile">
      {name?.trim() ? name.trim()[0].toUpperCase() : <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg>}
    </button>
  </header>;
}

const ICONS: Record<string, ReactNode> = {
  today: <path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  food: <><path d="M7 3v8a2 2 0 0 0 4 0V3M9 11v10" /><path d="M17 21V3c-2.5 1-4 4-4 8h4" /></>,
  history: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  coach: <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM18.5 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />,
};

/** Barra inferior: dos secciones a cada lado y el coach destacado en el centro. */
export function BottomNav({ page, features, onNavigate }: { page: AppPage; features: Features; onNavigate: (page: AppPage) => void }) {
  const item = (key: AppPage, label: string) => <button key={key} className={`${css.navItem} ${page === key ? `${css.navActive} active` : ""}`} onClick={() => onNavigate(key)} data-tour={`nav-${key}`} aria-current={page === key ? "page" : undefined}>
    <svg viewBox="0 0 24 24" aria-hidden="true">{ICONS[key]}</svg>{label}
  </button>;
  const left = [item("today", "Inicio"), features.calendar && item("calendar", "Calendario")].filter(Boolean);
  const right = [features.food && item("food", "Comida"), features.history && item("history", "Historial")].filter(Boolean);
  return <nav className={`bottom-nav ${css.nav}`} aria-label="Secciones">
    {left}
    {features.coach && <button className={`${css.coachButton} ${page === "coach" ? css.coachActive : ""}`} onClick={() => onNavigate("coach")} data-tour="nav-coach" aria-label="Coach" aria-current={page === "coach" ? "page" : undefined}>
      <svg viewBox="0 0 24 24" aria-hidden="true">{ICONS.coach}</svg><span>Coach</span>
    </button>}
    {right}
  </nav>;
}
