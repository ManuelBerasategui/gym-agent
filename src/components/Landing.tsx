import css from "./Landing.module.css";

/** Portada para quien entra por primera vez: explica la app antes de la encuesta. */
export default function Landing({ onStart }: { onStart: () => void }) {
  return (
    <main className={css.page}>
      <section className={css.hero}>
        <div>
          <p className={css.brand}>GYM <b>AGENT</b></p>
          <h1>Entrená. El coach anota y te dice qué sigue.</h1>
          <p className={css.lead}>Hablale como a un compañero de gimnasio. Registra tus series, te propone cuánto subir y te cambia el ejercicio si la máquina está ocupada.</p>
          <button onClick={onStart}>Empezar a entrenar</button>
          <p className={css.note}>Gratis y sin registrarte.</p>
        </div>
        <div className={css.chat} aria-label="Ejemplo de conversación con el coach">
          <p className={css.agent}>Hoy toca pecho, hombro y tríceps. ¿Probás subir 2,5 kg en press banca?</p>
          <p className={css.user}>Recién terminé 3 series de press inclinado</p>
          <p className={css.agent}>¡Bien ahí! ¿Con cuánto peso y cuántas repeticiones?</p>
          <p className={css.user}>18 kilos, 10 repes</p>
          <p className={css.agent}>Anotado: 3 series de 10 × 18 kg. Te queda una.</p>
        </div>
      </section>
      <section className={css.points}>
        <div><h2>Te avisa qué toca</h2><p>Abrís la app y ya sabés qué entrenar y con qué peso arrancar, según lo que hiciste la última vez.</p></div>
        <div><h2>Le hablás y anota</h2><p>Dictale las series en criollo. Si falta un dato, te lo pregunta.</p></div>
        <div><h2>La armás a tu gusto</h2><p>Calendario, historial, descansos: mostrá lo que usás y escondé el resto.</p></div>
      </section>
      <section className={css.last}><h2>¿Qué entrenamos hoy?</h2><button onClick={onStart}>Empezar a entrenar</button></section>
    </main>
  );
}
