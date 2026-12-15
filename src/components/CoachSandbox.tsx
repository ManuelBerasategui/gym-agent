"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { listenHold, speechSupported, wordsToDigits } from "@/lib/voice";
import css from "./CoachSandbox.module.css";

type Message = { role: "coach" | "you"; text: string };
type Step = "choice" | "group" | "exercises" | "configure" | "confirm" | "done";
type SetRecord = { reps: number; weight: number };
type ExerciseRecord = { name: string; targetSets: number; targetReps: number; targetWeight: number; sets: SetRecord[] };

const welcome = "¡Hola! Soy tu coach. ¿Ya tenés una rutina o querés que armemos una?";
const words = (value: string) => value.toLocaleLowerCase("es").normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Prueba guiada completamente local. No usa Auth, APIs, base de datos ni almacenamiento del navegador. */
export default function CoachSandbox() {
  const [messages, setMessages] = useState<Message[]>([{ role: "coach", text: welcome }]);
  const [step, setStep] = useState<Step>("choice");
  const [view, setView] = useState<"chat" | "exercise">("chat");
  const [floatingOpen, setFloatingOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [completed, setCompleted] = useState<ExerciseRecord[]>([]);
  const [queued, setQueued] = useState<string[]>([]);
  const [selectedExercise, setSelectedExercise] = useState("");
  const [active, setActive] = useState<ExerciseRecord | null>(null);
  const [targetSets, setTargetSets] = useState("");
  const [targetReps, setTargetReps] = useState("");
  const [targetWeight, setTargetWeight] = useState("");
  const [setReps, setSetReps] = useState("");
  const [setWeight, setSetWeight] = useState("");
  const [listening, setListening] = useState(false);
  const [voiceHint, setVoiceHint] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const stopListening = useRef<((cancel?: boolean) => void) | null>(null);

  useEffect(() => { end.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [messages, floatingOpen]);
  useEffect(() => () => stopListening.current?.(true), []);

  function reply(text: string) { setMessages((items) => [...items, { role: "coach", text }]); }
  function you(text: string) { setMessages((items) => [...items, { role: "you", text }]); }

  function pick(choice: "existing" | "build") {
    you(choice === "existing" ? "Ya tengo una rutina" : "Quiero que me armes una rutina");
    setStep("group");
    reply("Dale. ¿Qué vas a hacer hoy?");
    window.setTimeout(() => input.current?.focus(), 0);
  }

  function beginNext(name: string, rest: string[]) {
    setSelectedExercise(name);
    setQueued(rest);
    setTargetSets(""); setTargetReps(""); setTargetWeight("");
    setStep("configure");
    setView("chat"); setFloatingOpen(false);
  }

  function startExercise() {
    const sets = Number(targetSets), reps = Number(targetReps), weight = Number(targetWeight.replace(",", "."));
    if (!selectedExercise || !targetSets.trim() || !targetReps.trim() || !targetWeight.trim() || !Number.isInteger(sets) || sets < 1 || sets > 20 || !Number.isInteger(reps) || reps < 1 || reps > 100 || !Number.isFinite(weight) || weight < 0 || weight > 1000) return;
    const exercise = { name: selectedExercise, targetSets: sets, targetReps: reps, targetWeight: weight, sets: [] };
    setActive(exercise); setSetReps(String(reps)); setSetWeight(String(weight));
    setStep("exercises"); setView("exercise");
    reply(`Listo: ${exercise.name}, ${sets} series de ${reps} con ${weight} kg. Registrá cada serie acá o contámela en el chat del coach.`);
  }

  function logSet(reps: number, weight: number, count = 1) {
    if (!active || !Number.isInteger(reps) || reps < 1 || !Number.isFinite(weight) || weight < 0) return;
    const remaining = active.targetSets - active.sets.length;
    const amount = Math.min(Math.max(1, count), remaining);
    const added = Array.from({ length: amount }, () => ({ reps, weight }));
    const next = { ...active, sets: [...active.sets, ...added] };
    setActive(next); setSetReps(String(reps)); setSetWeight(String(weight));
    reply(`Anoté ${amount === 1 ? "1 serie" : `${amount} series`} de ${next.name}: ${reps} repeticiones × ${weight} kg. Van ${next.sets.length} de ${next.targetSets}.`);
    if (next.sets.length >= next.targetSets) {
      setCompleted((items) => [...items, next]);
      setActive(null); setView("chat");
      if (queued.length) {
        reply(`¡Bien, terminaste ${next.name}! Seguimos con ${queued[0]}. Definí series, repeticiones y peso para empezar.`);
        beginNext(queued[0], queued.slice(1));
      } else if (completed.length + 1 >= 5) {
        setStep("exercises");
        reply("¡Ya completaste cinco ejercicios! ¿Vas a sumar otro o guardamos lo de hoy como rutina?");
      } else {
        setStep("exercises");
        reply(`¡Bien, terminaste ${next.name}! ¿Qué ejercicio hacés ahora? También podés decirme que terminaste por hoy.`);
      }
    }
  }

  function send(raw = draft) {
    const text = raw.trim();
    if (!text) return;
    setDraft(""); you(text);
    const normalized = words(text);

    if (view === "exercise" && active) {
      const spokenNumbers = wordsToDigits(normalized);
      const reps = spokenNumbers.match(/\b(\d+)\s*(?:repeticiones|reps|repes)\b/)?.[1];
      const weight = spokenNumbers.match(/\b(\d+(?:[.,]\d+)?)\s*(?:kg|kilos?)\b/)?.[1];
      const count = spokenNumbers.match(/\b(\d+)\s*series?\b/)?.[1];
      if (reps && weight) {
        logSet(Number(reps), Number(weight.replace(",", ".")), Number(count ?? 1));
        return;
      }
      reply("Para anotarlo necesito repeticiones y peso, por ejemplo: “8 reps con 40 kg”. También podés usar el botón para registrar la serie.");
      return;
    }

    if (step === "group") {
      const found = ["pecho", "hombros", "hombro", "triceps", "espalda", "biceps", "piernas", "pierna", "cuerpo completo"]
        .filter((name) => new RegExp(`\\b${name}\\b`).test(normalized));
      setStep("exercises");
      reply(`Buenísimo, hoy vas a hacer ${found.length ? found.join(", ") : text}. ¿Qué ejercicios vas a hacer?`);
      return;
    }

    if (step === "exercises") {
      const done = /^(no|nada mas|no hago mas|termine|listo|eso es todo|ya esta)( por hoy)?[.! ]*$/i.test(normalized);
      const wantsSave = /\b(guardamos|guardar|guardalo|guardala|como rutina)\b/.test(normalized);
      if (wantsSave && completed.length) {
        setStep("confirm");
        reply(`Dale, hoy hiciste ${completed.map((item) => item.name).join(", ")}. ¿Querés guardar esta selección como una rutina?`);
        return;
      }
      if (done) {
        if (!completed.length) { reply("Todavía no terminaste ningún ejercicio. Decime qué vas a hacer o empezá con el que anotaste."); return; }
        setStep("confirm");
        reply(`Dale, hoy hiciste ${completed.map((item) => item.name).join(", ")}. ¿Querés guardar esta selección como una rutina?`);
        return;
      }
      const nextGroup = ["pecho", "hombros", "hombro", "triceps", "espalda", "biceps", "piernas", "pierna"]
        .find((name) => new RegExp(`\\b${name}\\b`).test(normalized));
      if (nextGroup && !/press|flexion|curl|remo|jalon|sentadilla|elevacion|apertura|polea|dominada|fondos/.test(normalized)) {
        reply(`Dale, sumamos ${nextGroup}. ¿Qué ejercicios vas a hacer?`);
        return;
      }
      const found = text.split(/,|\by\b|\btambien\b|\bdespues\b/i).map((item) => item.trim()).filter(Boolean);
      if (!found.length) { reply("Decime el nombre del ejercicio y seguimos."); return; }
      reply(`Anoté ${found.join(", ")} para hoy. Empezamos con ${found[0]}; antes de arrancar, indicá cuántas series, repeticiones y cuánto peso vas a usar.`);
      beginNext(found[0], found.slice(1));
      return;
    }

    if (step === "confirm") {
      if (/^(si|dale|guardala|guardemos|de una|ok)[.! ]*$/i.test(normalized)) {
        setStep("done");
        reply("Listo. En esta prueba quedó como rutina solo en pantalla; no se guardó en tu cuenta.");
      } else if (/^(no|ahora no|no por ahora)[.! ]*$/i.test(normalized)) {
        setStep("done"); reply("Perfecto. Terminó la prueba y no se guardó nada.");
      } else reply("¿Querés guardarla para esta prueba? Respondé “sí” o “no”.");
      return;
    }
    reply("Esta parte de la prueba ya terminó. Reiniciá para volver a empezar.");
  }

  function holdStart(event: ReactPointerEvent<HTMLButtonElement>) {
    event.preventDefault();
    if (stopListening.current) return;
    if (!speechSupported()) { setVoiceHint("Este navegador no permite dictar. Probá con Chrome o escribí el mensaje."); return; }
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Captura opcional para soltar fuera del botón. */ }
    setVoiceHint("Escuchando… soltá para enviar"); setListening(true);
    const stop = listenHold((transcript) => { stopListening.current = null; setListening(false); setVoiceHint(""); send(transcript); }, (error) => { stopListening.current = null; setListening(false); setVoiceHint(error); });
    stopListening.current = stop;
  }

  function holdEnd(cancel = false) {
    const stop = stopListening.current;
    if (!stop) return;
    stopListening.current = null;
    stop(cancel); setListening(false);
    setVoiceHint(cancel ? "Grabación cancelada." : "");
  }

  function restart() {
    setMessages([{ role: "coach", text: welcome }]);
    setStep("choice"); setView("chat"); setFloatingOpen(false); setCompleted([]); setQueued([]); setSelectedExercise(""); setActive(null); setDraft("");
  }

  const chatContents = <>
    <div className={css.messages} aria-live="polite">
      {messages.map((message, index) => <p key={index} className={`${css.message} ${message.role === "you" ? css.user : css.coach}`}>{message.text}</p>)}
      {step === "choice" && <div className={css.choices}><button onClick={() => pick("existing")}>Ya tengo una rutina <span>→</span></button><button onClick={() => pick("build")}>Quiero que me armes una <span>→</span></button></div>}
      {step === "configure" && <form className={css.setup} onSubmit={(event) => { event.preventDefault(); startExercise(); }}>
        <strong>Prepará {selectedExercise}</strong><div className={css.fields}>
          <label>Series<input required type="number" min="1" max="20" value={targetSets} onChange={(event) => setTargetSets(event.target.value)} /></label>
          <label>Repeticiones<input required type="number" min="1" max="100" value={targetReps} onChange={(event) => setTargetReps(event.target.value)} /></label>
          <label>Peso (kg; 0 si no usás)<input required type="number" min="0" step="0.5" value={targetWeight} onChange={(event) => setTargetWeight(event.target.value)} /></label>
        </div><button className={css.primary} disabled={!targetSets.trim() || !targetReps.trim() || !targetWeight.trim()}>Empezar este ejercicio <span>→</span></button>
      </form>}
      {step === "done" && <button className={css.restart} onClick={restart}>Probar otra vez desde cero</button>}
      <div ref={end} />
    </div>
    {step !== "choice" && step !== "done" && step !== "configure" && <><form className={css.composer} onSubmit={(event) => { event.preventDefault(); send(); }}><input ref={input} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Escribile al coach…" aria-label="Mensaje" /><button disabled={!draft.trim()} aria-label="Enviar">↑</button><button type="button" className={`${css.mic} ${listening ? css.micOn : ""}`} aria-label="Mantené apretado para hablar" onPointerDown={holdStart} onPointerUp={() => holdEnd()} onPointerLeave={() => holdEnd(true)} onPointerCancel={() => holdEnd(true)}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3m-4 0h8"/></svg></button></form>{voiceHint && <p className={css.voiceHint} role="status">{voiceHint}</p>}</>}
  </>;

  return <main className={css.page}>
    <header className={css.top}><div><strong>Modo de prueba</strong><span>Sesión temporal · no se guarda nada</span></div><button onClick={restart}>Empezar de cero</button></header>
    {view === "chat" ? <section className={css.chat} aria-label="Prueba del coach">{chatContents}</section> : <section className={css.workout} aria-label="Registro de ejercicio">
      <div className={css.exerciseTop}><span>EJERCICIO ACTUAL</span><strong>{active?.name}</strong><p>{active?.sets.length ?? 0} de {active?.targetSets} series · {active?.targetReps} repeticiones · {active?.targetWeight} kg</p></div>
      <div className={css.setList}>{active?.sets.map((set, index) => <div className={css.setRow} key={index}><strong>Serie {index + 1}</strong><span>{set.reps} reps × {set.weight} kg</span><b>✓</b></div>)}{active && active.sets.length < active.targetSets && <div className={`${css.setRow} ${css.currentSet}`}><strong>Serie {active.sets.length + 1}</strong><span>Lista para registrar</span></div>}</div>
      {active && <form className={css.logForm} onSubmit={(event) => { event.preventDefault(); logSet(Number(setReps), Number(setWeight.replace(",", "."))); }}><h2>Registrar serie {active.sets.length + 1}</h2><div className={css.fields}><label>Repeticiones<input type="number" min="1" value={setReps} onChange={(event) => setSetReps(event.target.value)} /></label><label>Peso (kg)<input type="number" min="0" step="0.5" value={setWeight} onChange={(event) => setSetWeight(event.target.value)} /></label></div><button className={css.primary}>Registrar serie <span>→</span></button><button type="button" className={css.talk} onClick={() => setFloatingOpen(true)}>Hablar con el coach</button></form>}
      {floatingOpen && <div className={css.overlay} role="dialog" aria-label="Chat con el coach"><section className={css.floatChat}><header><strong>Coach de esta sesión</strong><button onClick={() => setFloatingOpen(false)} aria-label="Cerrar chat">×</button></header>{chatContents}</section></div>}
      <button className={css.backChat} onClick={() => { setView("chat"); setFloatingOpen(false); }}>Volver al chat</button>
    </section>}
    <footer>Esta simulación no inicia sesión ni realiza cambios en tu cuenta. Recargar la página reinicia todo.</footer>
  </main>;
}
