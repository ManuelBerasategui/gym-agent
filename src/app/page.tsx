"use client";

import { useEffect, useState } from "react";

type Exercise = {
  name: string;
  focus: string;
  sets: number;
  reps: string;
  weight: string;
  previous: string;
  rest: number;
  icon: string;
};

const startingRoutine: Exercise[] = [
  { name: "Press banca", focus: "Pecho · compuesto", sets: 4, reps: "8", weight: "42,5 kg", previous: "La última: 40 kg × 8", rest: 90, icon: "PB" },
  { name: "Jalón al pecho", focus: "Espalda", sets: 3, reps: "10", weight: "35 kg", previous: "La última: 32,5 kg × 10", rest: 75, icon: "JP" },
  { name: "Press militar", focus: "Hombros", sets: 3, reps: "10", weight: "12 kg c/u", previous: "La última: 10 kg × 10", rest: 75, icon: "PM" },
  { name: "Remo sentado", focus: "Espalda", sets: 3, reps: "12", weight: "30 kg", previous: "La última: 27,5 kg × 12", rest: 60, icon: "RS" },
  { name: "Elevaciones laterales", focus: "Hombros", sets: 3, reps: "12", weight: "6 kg c/u", previous: "La última: 6 kg × 10", rest: 60, icon: "EL" },
  { name: "Tríceps en polea", focus: "Brazos", sets: 3, reps: "12", weight: "20 kg", previous: "La última: 17,5 kg × 12", rest: 60, icon: "TP" },
];

function formatRest(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
}

function ArrowIcon() {
  return <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h11M10 5l5 5-5 5" /></svg>;
}

function CheckIcon() {
  return <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-8" /></svg>;
}

function TimerIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8" /><path d="M12 9v4l3 2M9 2h6M12 2v3" /></svg>;
}

export default function Home() {
  const [exercises, setExercises] = useState(startingRoutine.map((exercise) => ({ ...exercise, completed: 0 })));
  const [activeIndex, setActiveIndex] = useState(0);
  const [restLeft, setRestLeft] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);
  const [sessionStarted, setSessionStarted] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!timerRunning) return;
    const interval = window.setInterval(() => {
      setRestLeft((seconds) => {
        if (seconds <= 1) {
          window.clearInterval(interval);
          setTimerRunning(false);
          setNotice("Descanso terminado. Cuando estés, seguí con la próxima serie.");
          return 0;
        }
        return seconds - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [timerRunning]);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const activeExercise = exercises[activeIndex];
  const completedExercises = exercises.filter((exercise) => exercise.completed === exercise.sets).length;
  const totalSets = exercises.reduce((sum, exercise) => sum + exercise.sets, 0);
  const completedSets = exercises.reduce((sum, exercise) => sum + exercise.completed, 0);
  const isFinished = completedExercises === exercises.length;

  function registerSet() {
    if (!activeExercise || activeExercise.completed >= activeExercise.sets) return;
    const nextCount = activeExercise.completed + 1;
    setSessionStarted(true);
    setExercises((current) => current.map((exercise, index) => index === activeIndex ? { ...exercise, completed: nextCount } : exercise));
    if (nextCount < activeExercise.sets) {
      setRestLeft(activeExercise.rest);
      setTimerRunning(true);
      setNotice(`Serie ${nextCount} de ${activeExercise.sets} registrada. A descansar.`);
    } else {
      setRestLeft(0);
      setTimerRunning(false);
      setNotice("Ejercicio completo. Buen trabajo.");
    }
  }

  function goToNextExercise() {
    const next = exercises.findIndex((exercise, index) => index > activeIndex && exercise.completed < exercise.sets);
    if (next >= 0) {
      setActiveIndex(next);
      setRestLeft(0);
      setTimerRunning(false);
      setNotice(`Sigue ${exercises[next].name}.`);
      return;
    }
    if (isFinished) setNotice("Entrenamiento terminado. ¡Excelente sesión!");
  }

  function selectExercise(index: number) {
    setActiveIndex(index);
    setRestLeft(0);
    setTimerRunning(false);
  }

  function toggleTimer() {
    if (restLeft === 0) return;
    setTimerRunning((running) => !running);
  }

  function skipRest() {
    setRestLeft(0);
    setTimerRunning(false);
    setNotice("Descanso salteado. Seguí cuando estés listo.");
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#inicio" aria-label="Gym Agent, inicio">
          <span className="brand-mark"><span /></span>
          <span className="brand-name">gym<span>agent</span></span>
        </a>
        <div className="topbar-right">
          <span className="sync-status"><span className="status-dot" /> Todo al día</span>
          <button className="avatar-button" aria-label="Abrir perfil">M</button>
        </div>
      </header>

      <div className="dashboard-layout" id="inicio">
        <aside className="side-rail" aria-label="Navegación principal">
          <span className="rail-label">TU ESPACIO</span>
          <button className="rail-link active" aria-current="page"><span className="rail-icon">⌂</span>Hoy</button>
          <button className="rail-link" onClick={() => setNotice("Tu historial va a aparecer acá.")}><span className="rail-icon">▤</span>Historial</button>
          <button className="rail-link" onClick={() => setNotice("Tu progreso se va a guardar con cada entrenamiento.")}><span className="rail-icon">↗</span>Progreso</button>
          <div className="rail-coach-card">
            <span className="coach-spark">✳</span>
            <p>Tu compañero<br />de entrenamiento</p>
            <span className="coach-online"><span className="status-dot" /> Listo para ayudarte</span>
          </div>
          <button className="rail-link rail-profile" onClick={() => setNotice("Pronto vas a poder configurar tu perfil.")}><span className="rail-icon">◎</span>Mi perfil</button>
        </aside>

        <section className="main-column" aria-labelledby="page-title">
          <div className="welcome-row">
            <div>
              <p className="eyebrow"><span className="today-dot" /> JUEVES · DÍA A</p>
              <h1 id="page-title">Tu entrenamiento<span className="heading-period">.</span></h1>
              <p className="welcome-subtitle">Una serie a la vez. Nosotros te acompañamos.</p>
            </div>
            <button className="date-chip" onClick={() => setNotice("Tu rutina está lista para hoy.")} aria-label="Fecha de hoy">
              <span className="date-day">10</span><span className="date-month">DIC<br /><b>2026</b></span>
            </button>
          </div>

          <section className="session-card" aria-label="Resumen del entrenamiento">
            <div className="session-card-glow" />
            <div className="session-card-top">
              <span className="session-tag"><span /> RUTINA DE HOY</span>
              <span className="session-level">DÍA A <span>·</span> TREN SUPERIOR</span>
            </div>
            <div className="session-title-row">
              <div>
                <h2>Fuerza<br /><em>y control.</em></h2>
                <p>Un entrenamiento completo, a tu ritmo.</p>
              </div>
              <div className="session-art" aria-hidden="true">
                <div className="art-disc disc-one" /><div className="art-disc disc-two" />
                <div className="art-bar" /><div className="art-grip" />
              </div>
            </div>
            <div className="session-footer">
              <div className="session-stats">
                <span><b>06</b><small>ejercicios</small></span>
                <i />
                <span><b>45′</b><small>aprox.</small></span>
                <i />
                <span><b>24</b><small>series</small></span>
              </div>
              <a className="text-link" href="#rutina">Ver rutina <ArrowIcon /></a>
            </div>
          </section>

          <section className="progress-section" aria-label="Progreso de la sesión">
            <div className="progress-copy">
              <div><span className="section-label">TU PROGRESO</span><strong>{completedExercises}<span>/{exercises.length}</span></strong></div>
              <span className="progress-caption">ejercicios listos</span>
            </div>
            <div className="progress-track" role="progressbar" aria-label="Progreso del entrenamiento" aria-valuenow={completedSets} aria-valuemin={0} aria-valuemax={totalSets}>
              <span style={{ width: `${(completedSets / totalSets) * 100}%` }} />
            </div>
            <div className="progress-bottom"><span>{completedSets} de {totalSets} series</span><span>{Math.round((completedSets / totalSets) * 100)}%</span></div>
          </section>

          <section className="active-workout" aria-label="Ejercicio actual">
            <div className="section-heading">
              <div><span className="section-label">AHORA</span><h2>{isFinished ? "Sesión completa" : "Tu siguiente serie"}</h2></div>
              <span className="step-indicator">{String(Math.min(activeIndex + 1, exercises.length)).padStart(2, "0")} <i>/</i> {String(exercises.length).padStart(2, "0")}</span>
            </div>

            {!isFinished && activeExercise && (
              <article className="exercise-focus">
                <div className="exercise-topline">
                  <div className="exercise-ident">
                    <span className="exercise-monogram">{activeExercise.icon}</span>
                    <div><span className="section-label">{activeExercise.focus}</span><h3>{activeExercise.name}</h3></div>
                  </div>
                  <button className="more-button" aria-label="Más opciones para el ejercicio" onClick={() => setNotice("Podés ajustar el peso o las repeticiones desde cada ejercicio.")}>···</button>
                </div>

                <div className="prescription-row">
                  <div className="prescription-value"><span>PESO</span><strong>{activeExercise.weight}</strong></div>
                  <div className="prescription-value"><span>OBJETIVO</span><strong>{activeExercise.reps} <small>reps</small></strong></div>
                  <div className="set-pips" aria-label={`${activeExercise.completed} de ${activeExercise.sets} series completadas`}>
                    {Array.from({ length: activeExercise.sets }, (_, index) => <span key={index} className={index < activeExercise.completed ? "done" : index === activeExercise.completed ? "next" : ""}>{index < activeExercise.completed ? <CheckIcon /> : index + 1}</span>)}
                  </div>
                </div>

                <div className="last-session"><span className="last-session-mark">↗</span><span>{activeExercise.previous}</span><span className="coach-hint">Buen punto de partida</span></div>

                <div className="action-row">
                  <button className={`primary-action ${activeExercise.completed === activeExercise.sets ? "complete-action" : ""}`} onClick={activeExercise.completed === activeExercise.sets ? goToNextExercise : registerSet}>
                    {activeExercise.completed === activeExercise.sets ? <><CheckIcon /> {isFinished ? "Listo por hoy" : "Siguiente ejercicio"}</> : <><span className="action-check">✓</span>{!sessionStarted ? "Empezar entrenamiento" : `Registrar serie ${activeExercise.completed + 1} de ${activeExercise.sets}`}<ArrowIcon /></>}
                  </button>
                  <button className="voice-action" onClick={() => setNotice("Pronto vas a poder contarle al coach cómo te fue en la serie.")} aria-label="Registrar una serie por voz"><span className="voice-wave"><i /><i /><i /><i /><i /></span><span>Voz</span></button>
                </div>
              </article>
            )}

            {isFinished && (
              <article className="finish-card"><span className="finish-icon"><CheckIcon /></span><div><h3>¡Sesión completada!</h3><p>Hiciste {completedSets} series. Gran trabajo hoy.</p></div><button onClick={() => setNotice("Tu resumen de entrenamiento va a estar disponible acá.")}>Ver resumen <ArrowIcon /></button></article>
            )}
          </section>

          <section className="routine-section" id="rutina">
            <div className="section-heading routine-heading">
              <div><span className="section-label">EL PLAN</span><h2>La rutina completa</h2></div>
              <button className="routine-edit" onClick={() => setNotice("Podés personalizar tu rutina con el coach.")}>Editar <span>↗</span></button>
            </div>
            <div className="routine-list">
              {exercises.map((exercise, index) => (
                <button key={exercise.name} className={`routine-row ${index === activeIndex && !isFinished ? "selected" : ""} ${exercise.completed === exercise.sets ? "exercise-done" : ""}`} onClick={() => selectExercise(index)}>
                  <span className="routine-index">{exercise.completed === exercise.sets ? <CheckIcon /> : String(index + 1).padStart(2, "0")}</span>
                  <span className="routine-name"><strong>{exercise.name}</strong><small>{exercise.focus}</small></span>
                  <span className="routine-prescription"><strong>{exercise.sets} × {exercise.reps}</strong><small>{exercise.weight}</small></span>
                  <span className="routine-arrow"><ArrowIcon /></span>
                </button>
              ))}
            </div>
          </section>

          <footer className="main-footer"><span>HECHO PARA ENTRENAR MEJOR</span><span>Tu compañero, serie a serie <span className="footer-heart">✳</span></span></footer>
        </section>

        <aside className="right-column" aria-label="Descanso y consejo">
          <section className={`timer-card ${timerRunning ? "timer-active" : ""}`}>
            <div className="timer-heading"><span className="section-label">DESCANSO</span><TimerIcon /></div>
            <div className="timer-value">{formatRest(restLeft || (activeExercise?.rest ?? 90))}</div>
            <p>{timerRunning ? "Respirá. La próxima serie te espera." : restLeft > 0 ? "Descanso en pausa" : "Entre series, recuperá."}</p>
            <div className="timer-progress"><span style={{ width: timerRunning ? `${(restLeft / (activeExercise?.rest ?? 90)) * 100}%` : "0%" }} /></div>
            {restLeft > 0 ? <div className="timer-controls"><button onClick={toggleTimer}>{timerRunning ? "Pausar" : "Reanudar"}</button><button onClick={skipRest}>Saltear <ArrowIcon /></button></div> : <span className="timer-note">Se activa al registrar una serie</span>}
          </section>

          <section className="coach-card">
            <div className="coach-card-heading"><span className="coach-mini-mark">✳</span><span className="section-label">TU COACH</span><span className="coach-status"><span className="status-dot" /> activo</span></div>
            <p className="coach-message">“La última vez hiciste <b>40 kg</b> en press banca. Hoy podés probar un poco más si te sentís bien.”</p>
            <button className="coach-question" onClick={() => setNotice("El coach va a poder responderte durante tu entrenamiento.")}>¿Cómo venís hoy? <ArrowIcon /></button>
          </section>

          <section className="session-note">
            <span className="note-icon">i</span>
            <p>Si una serie se siente pesada, bajá un poco el peso. La técnica va primero.</p>
          </section>

          <div className="right-decoration" aria-hidden="true"><span>G</span><i /><i /><i /></div>
        </aside>
      </div>

      <nav className="mobile-nav" aria-label="Navegación inferior">
        <button className="mobile-nav-link current"><span>⌂</span>Hoy</button>
        <button className="mobile-nav-link" onClick={() => document.getElementById("rutina")?.scrollIntoView({ behavior: "smooth" })}><span>▤</span>Rutina</button>
        <button className="mobile-nav-link" onClick={() => setNotice("Tu progreso se va a guardar con cada entrenamiento.")}><span>↗</span>Progreso</button>
        <button className="mobile-nav-link" onClick={() => setNotice("El coach está listo para acompañarte.")}><span>✳</span>Coach</button>
      </nav>
      {notice && <div className="toast" role="status">{notice}</div>}
    </main>
  );
}
