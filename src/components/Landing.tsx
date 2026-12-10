import css from "./Landing.module.css";

const WEEK = ["L", "M", "M", "J", "V", "S", "D"];

/** Portada de primera visita: el celular en foco, la app desenfocada a los costados. */
export default function Landing({ onStart }: { onStart: () => void }) {
  return (
    <main className={css.stage}>
      <div className={`${css.phone} ${css.left}`} aria-hidden>
        <div className={css.screen}>
          <strong className={css.title}>Diciembre</strong>
          <div className={css.cal}>{WEEK.map((d, i) => <i key={i}>{d}</i>)}{Array.from({ length: 35 }, (_, i) => <b key={i} className={[1, 2, 4, 8, 9, 11, 15].includes(i) ? css.done : ""}>{i + 1}</b>)}</div>
          <div className={css.block} /><div className={css.block} />
        </div>
      </div>
      <div className={`${css.phone} ${css.right}`} aria-hidden>
        <div className={css.screen}>
          <strong className={css.title}>Press banca</strong>
          <div className={css.weight}>42,5</div>
          <div className={css.feel}><span /><span /><span /></div>
          <div className={css.block} /><div className={css.cta} />
        </div>
      </div>

      <section className={css.copy}>
        <p className={css.brand}>Gym Agent</p>
        <h1>Vos entrená. El coach anota.</h1>
        <p className={css.lead}>Contale qué hiciste, hablando. Registra tus series y te dice cuánto subir.</p>
        <button onClick={onStart}>Empezar a entrenar</button>
      </section>

      <div className={`${css.phone} ${css.focus}`} role="img" aria-label="Ejemplo: el usuario cuenta que terminó tres series y el coach le pregunta el peso y las registra">
        <div className={css.screen}>
          <strong className={css.title}>Tu coach</strong>
          <div className={css.progress}><b>Press inclinado</b><span>3/4 series</span></div>
          <div className={css.chat}>
            <p className={css.agent}>Hoy toca pecho, hombro y tríceps. ¿Probás subir 2,5 kg en press banca?</p>
            <p className={css.user}>Recién terminé 3 series de press inclinado</p>
            <p className={css.agent}>¡Bien ahí! ¿Con cuánto peso y cuántas repeticiones?</p>
            <p className={css.user}>18 kilos, 10 repes</p>
            <p className={css.agent}>Anotado: 3 series de 10 × 18 kg. Te queda una.</p>
          </div>
          <div className={css.input}><span>Contame qué hiciste</span><em><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg></em></div>
        </div>
      </div>
    </main>
  );
}
