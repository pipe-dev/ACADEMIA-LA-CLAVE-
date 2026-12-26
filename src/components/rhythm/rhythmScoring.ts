import { RhythmPatternItem, UserTapRecord } from './rhythmTypes';

/**
 * Calcula las ventanas de tolerancia (en ms) escaladas al pulso actual del metrónomo (`beatMs`).
 * Garantiza que en tempos rápidos el punto medio entre dos golpes del metrónomo (`beatMs / 2`)
 * nunca pueda aprobarse como "a tiempo".
 */
export function getMetronomeWindows(beatMs: number) {
  const safeBeatMs = Number.isFinite(beatMs) && beatMs > 0 ? beatMs : 600;
  const maxWindow = Math.min(300, safeBeatMs * 0.5);
  const perfectWindow = Math.min(50, maxWindow * 0.35);
  const goodWindow = Math.min(130, safeBeatMs * 0.3);
  const inTimeWindow = Math.min(220, safeBeatMs * 0.45);
  return { perfectWindow, goodWindow, inTimeWindow, maxWindow };
}

/**
 * Momento en que el dedo tocó la pantalla. En un teléfono lento el evento se atiende cientos de ms después:
 * se usa la hora que le puso el sistema, no la hora en que la app llegó a procesarlo.
 */
export function resolveTapMoment(eventTimeStamp: number | undefined, now: number): number {
  if (typeof eventTimeStamp !== 'number' || !Number.isFinite(eventTimeStamp) || eventTimeStamp <= 0) return now;
  const delay = now - eventTimeStamp;
  return delay >= 0 && delay <= 5000 ? eventTimeStamp : now;
}

/**
 * Califica un golpe del usuario frente al pulso más cercano del metrónomo.
 * Entre menor es la desviación (en ms), estrictamente mayor es el puntaje (0..100).
 */
export function scoreMetronomeDeviation(deviationMs: number, beatMs: number): number {
  if (!Number.isFinite(deviationMs)) return 0;
  const dev = Math.abs(deviationMs);
  const { perfectWindow, goodWindow, inTimeWindow, maxWindow } = getMetronomeWindows(beatMs);

  if (dev <= perfectWindow) {
    return 100 - (dev / perfectWindow) * 5;
  }
  if (dev <= goodWindow) {
    return 95 - ((dev - perfectWindow) / Math.max(1, goodWindow - perfectWindow)) * 15;
  }
  if (dev <= inTimeWindow) {
    return 80 - ((dev - goodWindow) / Math.max(1, inTimeWindow - goodWindow)) * 45;
  }
  if (dev < maxWindow) {
    return Math.max(0, 35 - ((dev - inTimeWindow) / Math.max(1, maxWindow - inTimeWindow)) * 35);
  }
  return 0;
}

export function getMetronomeFeedback(deviationMs: number, beatMs: number): {
  label: string;
  color: string;
  keepsCombo: boolean;
} {
  const dev = Math.abs(deviationMs);
  const { perfectWindow, goodWindow, inTimeWindow } = getMetronomeWindows(beatMs);

  if (dev <= perfectWindow) {
    return { label: '¡Perfecto!', color: 'text-emerald-400', keepsCombo: true };
  }
  if (dev <= goodWindow) {
    return { label: '¡Bien!', color: 'text-amber-400', keepsCombo: true };
  }
  if (dev <= inTimeWindow) {
    return { label: '¡A tiempo!', color: 'text-sky-400', keepsCombo: false };
  }
  return { label: '¡A destiempo!', color: 'text-rose-400', keepsCombo: false };
}

/**
 * Evalúa la secuencia completa desde el primer golpe hasta el último,
 * midiendo cada toque por instrumento esperado y desviación contra el pulso más cercano del metrónomo.
 */
export function evaluateMetronomeTaps(
  pattern: RhythmPatternItem[],
  taps: UserTapRecord[],
  beatMs: number
): number {
  if (pattern.length === 0) return 100;
  if (taps.length === 0) return 0;

  let totalPrecision = 0;
  pattern.forEach((expected, idx) => {
    const userTap = taps[idx];
    if (!userTap || userTap.instrument !== expected.instrument) return;

    const devMs =
      userTap.deviationMs ??
      Math.abs(userTap.time - Math.round(userTap.time / beatMs) * beatMs);
    totalPrecision += scoreMetronomeDeviation(devMs, beatMs);
  });

  const rawScore = Math.round(totalPrecision / pattern.length);
  return Math.max(0, Math.min(100, rawScore));
}
