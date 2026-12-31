import styles from "./FoodTracker.module.css";

/** Explica de dónde salen los números, para el socio y para el gimnasio. */
export default function FoodSources() {
  return <details className={styles.sources}>
    <summary>De dónde salen estos números</summary>
    <p><strong>La fuente.</strong> Los valores por 100 gramos son los de la base oficial de alimentos del Departamento de Agricultura de Estados Unidos (USDA FoodData Central, tabla FNDDS 2021-2023). Es pública y de uso libre. La morcilla sale de otra tabla del mismo organismo.</p>
    <p><strong>La cuenta.</strong> Valor cada 100 gramos × los gramos que comiste ÷ 100. La inteligencia artificial no inventa ni calcula estos números.</p>
    <p><strong>Platos de acá.</strong> El choripán, el locro o el guiso no están en esa tabla: se calculan sumando sus ingredientes, y te mostramos cuáles. Algunos cortes argentinos usan el equivalente más parecido, y también te lo decimos.</p>
    <p><strong>Productos de paquete.</strong> Lo más exacto es la etiqueta: podés cargarla vos. Los bizcochitos de grasa ya usan la de 9 de Oro Clásicos.</p>
    <p><strong>Los límites.</strong> Es una estimación. La porción, el aceite y la receta cambian el resultado, por eso podés corregir los gramos. No reemplaza a un nutricionista ni sirve para tratar enfermedades.</p>
    <p><a href="https://fdc.nal.usda.gov/" target="_blank" rel="noreferrer">Ver la base del USDA</a></p>
  </details>;
}
