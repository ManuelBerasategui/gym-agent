import { plainExercise } from "@/lib/adaptive";

/**
 * Demostraciones cortas (10 a 18 segundos) del canal Renaissance Periodization en YouTube: todas con la misma estética.
 * Se muestran con el reproductor oficial. Para sumar una: nombre del catálogo → id del video.
 */
const VIDEOS: Record<string, string> = {
  "Press banca": "gMgvBspQ9lk", "Press banca con mancuernas": "YQ2s_Y7g5Qk", "Press inclinado con barra": "lJ2o89kcnxY",
  "Press inclinado con mancuernas": "5CECBjd7HLQ", "Press inclinado en máquina": "TrTSvn5-MTk", "Press de pecho en máquina": "NwzUje3z0qY",
  "Aperturas": "JFm8KbhjibM", "Aperturas con mancuernas": "JFm8KbhjibM", "Aperturas en polea": "4mfLHnFL0Uw", "Cruce de poleas": "4mfLHnFL0Uw",
  "Flexiones de brazos": "mm6_WcoCVTA", "Pullover con mancuerna": "jQjWlIwG4sI",
  "Press militar": "G2qpTG1Eh40", "Press de hombros en máquina": "WvLMauqrnK8", "Elevaciones laterales": "OuG1smZTsQQ",
  "Elevaciones laterales en polea": "2OMbdPF7mz4", "Elevaciones frontales con mancuernas": "hRJ6tR5-if0", "Pájaros con mancuernas": "34gVHrkaiz0",
  "Pájaros en máquina": "5YK4bgzXDp0", "Face pull": "-MODnZdnmAQ", "Face pull en polea": "-MODnZdnmAQ",
  "Tríceps en polea": "6Fzep104f0s", "Extensión de tríceps con cuerda": "-xa-6cQaZKY", "Extensión de tríceps sobre la cabeza": "kqidUIf1eJE",
  "Press francés": "l3rHYPtMUo8", "Fondos en paralelas": "4LA1kF7yCGo", "Fondos en máquina": "OChuGyCSC7U",
  "Curl de bíceps": "JnLFSFurrqQ", "Curl de bíceps con barra": "JnLFSFurrqQ", "Curl de bíceps con mancuernas": "iixND1P2lik",
  "Curl de bíceps en polea": "opFVuRi_3b8", "Curl martillo": "XOEL4MgekYE",
  "Jalón al pecho": "EUIri47Epcg", "Jalón al pecho agarre ancho": "YCKPD4BSD2E", "Jalón al pecho agarre neutro": "--utaPT7XYQ", "Jalón agarre cerrado": "GRHLNfmr_oI", "Jalón al pecho agarre cerrado invertido": "VprlTxpB1rk",
  "Dominadas asistidas": "8ygapPMYK1I", "Crunch en polea": "6GMKPQVERzw",
  "Remo sentado": "UCXxvVItLoM", "Remo en polea baja": "UCXxvVItLoM", "Remo con barra": "6FZHJGzMFEc", "Remo con barra T": "yPis7nlbqdY",
  "Remo con mancuerna": "DMo3HJoawrU", "Remo en máquina": "_FrrYQxA6kc", "Remo invertido": "KOaCM1HMwU0",
  "Peso muerto": "AweC3UaM14o", "Peso muerto sumo": "pfSMst14EFk", "Peso muerto rumano": "CN_7cz3P-1U", "Peso muerto rumano con mancuernas": "cYKYGwcg0U8",
  "Sentadilla": "i7J5h7BJ07g", "Sentadilla frontal": "HHxNbhP16UE", "Sentadilla hack": "rYgNArpwE7E", "Sentadilla en Smith": "-eO_VydErV0", "Sentadilla búlgara": "jNihW0WDIL4",
  "Prensa": "yZmx_Ac3880", "Estocadas": "eFWCn5iEbTU", "Sillón de cuádriceps": "m0FOpMEgero", "Extensión de cuádriceps en máquina": "m0FOpMEgero",
  "Curl femoral": "n5WDXD_mpVY", "Curl femoral acostado": "n5WDXD_mpVY", "Curl femoral sentado": "Orxowest56U",
  "Hip thrust": "EF7jXP17DPE", "Hip thrust en máquina": "ZSPmIyX9RZs", "Elevación de gemelos": "N3awlEyTY98", "Gemelos de pie": "N3awlEyTY98",
  "Elevación de piernas": "7FwGZ8qY5OU",
};
const byName = new Map(Object.entries(VIDEOS).map(([name, id]) => [plainExercise(name), id]));

export const exerciseVideo = (name: string): string | null => byName.get(plainExercise(name)) ?? null;
