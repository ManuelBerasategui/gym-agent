"use client";

import { useEffect, useRef, useState } from "react";
import css from "./CoachSandbox.module.css";

type Message = { role: "coach" | "you"; text: string };
type Step = "choice" | "group" | "exercises" | "confirm" | "done";

const welcome = "¡Hola! Soy tu coach. ¿Ya tenés una rutina o querés que armemos una?";

/** Prueba guiada completamente local. No usa Auth, APIs, base de datos ni almacenamiento del navegador. */
export default function CoachSandbox() {
  const [messages, setMessages] = useState<Message[]>([{ role: "coach", text: welcome }]);
  const [step, setStep] = useState<Step>("choice");
  const [draft, setDraft] = useState("");
  const [groups, setGroups] = useState<string[]>([]);
  const [exercises, setExercises] = useState<string[]>([]);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { end.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [messages]);

  function reply(text: string) {
    setMessages((items) => [...items, { role: "coach", text }]);
  }

  function pick(choice: "existing" | "build") {
    setMessages((items) => [...items, { role: "you", text: choice === "existing" ? "Ya tengo una rutina" : "Quiero que me armes una rutina" }]);
    setStep("group");
    reply("Dale. ¿Qué vas a hacer hoy?");
    window.setTimeout(() => input.current?.focus(), 0);
  }

  function send(raw = draft) {
    const text = raw.trim();
    if (!text) return;
    setDraft("");
    setMessages((items) => [...items, { role: "you", text }]);
    const normalized = text.toLocaleLowerCase("es").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (step === "group") {
      const found = ["pecho", "hombros", "hombro", "triceps", "espalda", "biceps", "piernas", "pierna", "cuerpo completo"]
        .filter((name) => new RegExp(`\\b${name}\\b`).test(normalized));
      const nextGroups = [...new Set([...groups, ...(found.length ? found : [text])])];
      setGroups(nextGroups);
      setStep("exercises");
      reply(`Buenísimo, hoy vas a hacer ${found.length ? found.join(", ") : text}. ¿Qué ejercicios vas a hacer?`);
      return;
    }
    if (step === "exercises") {
      const done = /^(no|nada mas|no hago mas|termine|terminé|listo|eso es todo|ya esta|ya está)( por hoy)?[.! ]*$/i.test(normalized);
      if (done) {
        if (!exercises.length) { reply("Todavía no anoté ejercicios. Decime cuáles vas a hacer."); return; }
        setStep("confirm");
        reply(`Dale, para hoy anoté ${exercises.join(", ")}. ¿Querés guardar esta selección como una rutina?`);
        return;
      }
      const nextGroup = ["pecho", "hombros", "hombro", "triceps", "espalda", "biceps", "piernas", "pierna"]
        .find((name) => new RegExp(`\\b${name}\\b`).test(normalized));
      if (nextGroup && !/press|flexion|curl|remo|jalon|sentadilla|elevacion|apertura|polea|dominada|fondos/.test(normalized)) {
        setGroups((items) => [...new Set([...items, nextGroup])]);
        reply(`Dale, sumamos ${nextGroup}. ¿Qué ejercicios vas a hacer?`);
        return;
      }
      const found = text.split(/,|\by\b|\btambien\b|\bdespues\b/i).map((item) => item.trim()).filter(Boolean);
      const nextExercises = [...new Set([...exercises, ...found])];
      setExercises(nextExercises);
      reply(`Anoté ${found.join(", ")} para esta prueba. ¿Vas a sumar otro ejercicio o grupo muscular, o terminaste por hoy?`);
      return;
    }
    if (step === "confirm") {
      if (/^(si|sí|dale|guardala|guardemos|de una|ok)[.! ]*$/i.test(normalized)) {
        setStep("done");
        reply("Listo. En esta prueba quedó como rutina solo en pantalla; no se guardó en tu cuenta.");
      } else if (/^(no|ahora no|no por ahora)[.! ]*$/i.test(normalized)) {
        setStep("done");
        reply("Perfecto. Terminó la prueba y no se guardó nada.");
      } else reply("¿Querés guardarla para esta prueba? Respondé “sí” o “no”.");
      return;
    }
    reply("Esta parte de la prueba ya terminó. Reiniciá para volver a empezar desde cero.");
  }

  function restart() {
    setMessages([{ role: "coach", text: welcome }]);
    setStep("choice"); setGroups([]); setExercises([]); setDraft("");
  }

  return <main className={css.page}>
    <header className={css.top}><div><strong>Modo de prueba</strong><span>Sesión temporal · no se guarda nada</span></div><button onClick={restart}>Empezar de cero</button></header>
    <section className={css.chat} aria-label="Prueba del coach">
      <div className={css.messages} aria-live="polite">
        {messages.map((message, index) => <p key={index} className={`${css.message} ${message.role === "you" ? css.user : css.coach}`}>{message.text}</p>)}
        {step === "choice" && <div className={css.choices}><button onClick={() => pick("existing")}>Ya tengo una rutina <span>→</span></button><button onClick={() => pick("build")}>Quiero que me armes una <span>→</span></button></div>}
        <div ref={end} />
      </div>
      {step !== "choice" && step !== "done" && <form className={css.composer} onSubmit={(event) => { event.preventDefault(); send(); }}><input ref={input} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Escribile al coach…" aria-label="Mensaje" /><button disabled={!draft.trim()} aria-label="Enviar">↑</button></form>}
      {step === "done" && <button className={css.restart} onClick={restart}>Probar otra vez desde cero</button>}
    </section>
    <footer>Este modo es una simulación aislada para recorrer el flujo. No inicia sesión ni realiza cambios en tu cuenta.</footer>
  </main>;
}
