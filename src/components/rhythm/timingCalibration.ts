// Desfase constante entre lo que se oye y lo que se toca: depende del altavoz y la pantalla de cada teléfono,
// y no todos lo informan bien. Se aprende de los últimos golpes y se descuenta en el siguiente intento.
// Solo pule golpes que ya eran buenos: tocar parejo pero tarde o a contratiempo ni se aprende ni se perdona.
import { getMetronomeWindows } from './rhythmScoring';

const STORAGE_KEY = 'laclave_rhythm_timing_v1';
const MAX_SAMPLES = 16;
const MIN_SAMPLES = 6;
const MAX_BIAS_MS = 60;
const MAX_SPREAD_MS = 40;

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** Con pocos golpes, o si están dispersos, devuelve 0: solo se corrige un desfase que se repite. */
export function computeTimingBias(samples: number[], beatMs: number): number {
  if (samples.length < MIN_SAMPLES) return 0;
  const center = median(samples);
  const spread = median(samples.map((s) => Math.abs(s - center)));
  if (spread > MAX_SPREAD_MS) return 0;
  const limit = Math.min(MAX_BIAS_MS, beatMs * 0.12);
  return Math.max(-limit, Math.min(limit, center));
}

/** Un golpe a destiempo no enseña nada sobre el teléfono */
export function isLearnableTap(offsetMs: number, beatMs: number): boolean {
  return Math.abs(offsetMs) <= getMetronomeWindows(beatMs).goodWindow;
}

/** Desviación con el ajuste aplicado. Fuera de la ventana "¡Bien!" queda intacta, y nunca empeora un golpe. */
export function adjustDeviation(offsetMs: number, bias: number, beatMs: number): number {
  const real = Math.abs(offsetMs);
  return isLearnableTap(offsetMs, beatMs) ? Math.min(real, Math.abs(offsetMs - bias)) : real;
}

const storageKey = (headphones: boolean) => `${STORAGE_KEY}_${headphones ? 'audifonos' : 'altavoz'}`;

export function loadTimingSamples(headphones: boolean): number[] {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(headphones)) || '[]');
    return Array.isArray(saved) ? saved.filter((s) => Number.isFinite(s)).slice(-MAX_SAMPLES) : [];
  } catch {
    return [];
  }
}

export function saveTimingSamples(headphones: boolean, samples: number[]): void {
  try {
    localStorage.setItem(storageKey(headphones), JSON.stringify(samples.slice(-MAX_SAMPLES).map(Math.round)));
  } catch {}
}
