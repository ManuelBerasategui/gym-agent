"use client";

import type { ReactNode } from "react";
import css from "./Structure.module.css";

export type AppPage = "today" | "calendar" | "coach" | "food" | "history" | "preferences" | "training" | "routine" | "gym" | "classes";
export type Features = { coach: boolean; food: boolean; calendar: boolean; history: boolean };

/** Lee qué secciones quiere usar. Lo que no está guardado cuenta como activado. */
export function featuresOf(visible?: Record<string, boolean>): Features {
  return { coach: visible?.coach !== false, food: visible?.food !== false, calendar: visible?.calendar !== false, history: visible?.history !== false };
}

/** Encabezado de todas las pantallas: título a la izquierda, perfil a la derecha. */
export function TopBar({ title, name, onProfile, onBack, bell }: { title?: ReactNode; name?: string | null; onProfile: () => void; onBack?: () => void; /** Notificaciones: cuántas hay sin decidir. */ bell?: { count: number; onOpen: () => void } }) {
  return <header className={`app-header ${css.topBar}`}>
    {onBack ? <button className={css.back} onClick={onBack} aria-label="Volver">‹</button> : null}
    <div className={css.topTitle}>{title ?? <span className="wordmark">COACH</span>}</div>
    {bell && <button className={css.bell} onClick={bell.onOpen} data-tour="bell" aria-label={bell.count ? `Notificaciones: ${bell.count} sin ver` : "Notificaciones"}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10a6 6 0 0 1 12 0c0 5 2 6.5 2 6.5H4S6 15 6 10Z" /><path d="M10 20a2.2 2.2 0 0 0 4 0" /></svg>
      {bell.count > 0 && <b aria-hidden="true">{bell.count}</b>}
    </button>}
    <button className={css.avatar} onClick={onProfile} aria-label="Perfil y preferencias" data-tour="profile">
      {name?.trim() ? name.trim()[0].toUpperCase() : <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg>}
    </button>
  </header>;
}

// Íconos del rediseño visual (trazo 1,8).
const ICONS: Record<string, ReactNode> = {
  today: <><path d="m3 10 9-7 9 7" /><path d="M5 9v11h14V9M9 20v-6h6v6" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2.5" /><path d="M7 3v4m10-4v4M3 10h18" /></>,
  food: <><circle cx="12" cy="13" r="7.5" /><path d="M4 3v5M2 3v3a2 2 0 0 0 4 0V3M4 8v13M19 3v18m0-18c-2 2-3 4-3 7h3" /></>,
  history: <><path d="M4 19V5m0 14h17" /><path d="m7 15 4-4 3 2 6-7" /><path d="M16 6h4v4" /></>,
  coach: <><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-5.5a7.5 7.5 0 1 1 17-4Z" /><path d="M8 12h.01M12 12h.01M16 12h.01" strokeWidth="2.6" /></>,
};

/** El mismo ícono del coach en todas las pantallas. */
export function CoachIcon() { return <svg viewBox="0 0 24 24" aria-hidden="true">{ICONS.coach}</svg>; }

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
