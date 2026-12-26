import {
  getMetronomeWindows,
  scoreMetronomeDeviation,
  getMetronomeFeedback,
  evaluateMetronomeTaps,
  resolveTapMoment,
} from '../rhythmScoring';
import { adjustDeviation, computeTimingBias, isLearnableTap } from '../timingCalibration';
import { difficultyLevels, getRhythmChallengeConfig, rhythmPatterns } from '../../../data/tunerLevelsData';

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

console.log('--- Running Metronome-Anchor Rhythm Scoring Tests ---');

// 1. Estrictamente decreciente con la desviación frente al pulso del metrónomo
for (const bpm of [80, 100, 120, 160, 220, 290]) {
  const beatMs = (60 / bpm) * 1000;
  const { perfectWindow, goodWindow, maxWindow } = getMetronomeWindows(beatMs);

  assert(scoreMetronomeDeviation(0, beatMs) === 100, `${bpm} BPM: 0ms must score 100`);
  assert(
    Math.abs(scoreMetronomeDeviation(perfectWindow, beatMs) - 95) < 0.01,
    `${bpm} BPM: perfectWindow edge must score ~95`
  );
  assert(
    Math.abs(scoreMetronomeDeviation(goodWindow, beatMs) - 80) < 0.01,
    `${bpm} BPM: goodWindow edge must score ~80`
  );
  assert(
    scoreMetronomeDeviation(beatMs / 2, beatMs) === 0,
    `${bpm} BPM: hitting exactly halfway between metronome ticks (contratiempo) must score 0`
  );

  for (let d = 0; d < maxWindow - 2; d += 2) {
    const s1 = scoreMetronomeDeviation(d, beatMs);
    const s2 = scoreMetronomeDeviation(d + 2, beatMs);
    assert(
      s1 > s2,
      `${bpm} BPM: score must strictly decrease as deviation grows (${d}ms=${s1} vs ${d + 2}ms=${s2})`
    );
  }
}
console.log('✅ Monotonicity & BPM scaling verified across 80..290 BPM');

// 2. El usuario puede empezar cuando quiera tras la guía; se evalúa frente a CUALQUIER pulso del metrónomo
{
  const beatMs = 500; // 120 BPM
  const pattern = rhythmPatterns[11]; // [kick, clap, kick, clap]

  // Usuario espera 3 pulsos completos en silencio y luego empieza en el pulso 3, 4, 5, 6 exactos
  const waitedTaps = pattern.map((p, i) => ({
    time: (3 + i) * beatMs,
    instrument: p.instrument,
  }));
  assert(
    evaluateMetronomeTaps(pattern, waitedTaps, beatMs) === 100,
    'Waiting multiple metronome beats before first tap and hitting on beats must score 100'
  );

  // Usuario deja espacios entre golpes pero siempre cae cerca de pulsos del metrónomo (pulsos 1, 3, 6, 8 ±12ms)
  const spacedBeats = [1, 3, 6, 8];
  const spacedTaps = pattern.map((p, i) => ({
    time: spacedBeats[i] * beatMs + (i % 2 === 0 ? 12 : -10),
    instrument: p.instrument,
  }));
  const spacedScore = evaluateMetronomeTaps(pattern, spacedTaps, beatMs);
  assert(
    spacedScore >= 98,
    `Taps landing within ±12ms of any metronome beat must score >= 98, got ${spacedScore}`
  );
}
console.log('✅ First-tap-to-last-tap timing against any metronome pulse verified');

// 3. Coherencia de etiquetas y calificación en todos los niveles (Fácil, Medio, Difícil, Maestro)
for (const diff of ['Fácil', 'Medio', 'Difícil', 'Maestro'] as const) {
  difficultyLevels[diff].forEach((val, idx) => {
    if (val !== 0) return;
    const lvl = idx + 1;
    const cfg = getRhythmChallengeConfig(diff, lvl);
    const beatMs = (60 / cfg.bpm) * 1000;
    const { perfectWindow, inTimeWindow } = getMetronomeWindows(beatMs);

    // La guía solo puede enseñar golpes sobre el pulso: un contratiempo imitado fielmente reprobaría
    cfg.pattern.forEach((p, i) => {
      const off = Math.abs(p.time - Math.round(p.time / beatMs) * beatMs);
      assert(off <= 2, `${diff} level ${lvl} hit ${i + 1} (${p.time}ms) is ${off.toFixed(1)}ms off the pulse`);
    });

    // Golpes precisos sobre pulsos del metrónomo (empezando desde el pulso 2)
    const exactTaps = cfg.pattern.map((p, i) => ({
      time: (2 + i) * beatMs,
      instrument: p.instrument,
    }));
    assert(
      evaluateMetronomeTaps(cfg.pattern, exactTaps, beatMs) === 100,
      `${diff} level ${lvl} on-metronome taps must score 100`
    );

    // Golpes dentro de perfectWindow -> >= 95%
    const nearTaps = cfg.pattern.map((p, i) => ({
      time: (1 + i) * beatMs + (i % 2 === 0 ? perfectWindow * 0.6 : -perfectWindow * 0.6),
      instrument: p.instrument,
    }));
    const nearScore = evaluateMetronomeTaps(cfg.pattern, nearTaps, beatMs);
    assert(nearScore >= 95, `${diff} level ${lvl} near taps must score >= 95, got ${nearScore}`);

    // Golpes imprecisos (en banda ¡A tiempo! / ¡A destiempo!) -> reprueban (< 80%)
    const sloppyOffset = (inTimeWindow + getMetronomeWindows(beatMs).goodWindow) / 2;
    const sloppyTaps = cfg.pattern.map((p, i) => ({
      time: (1 + i) * beatMs + sloppyOffset,
      instrument: p.instrument,
    }));
    const sloppyScore = evaluateMetronomeTaps(cfg.pattern, sloppyTaps, beatMs);
    assert(sloppyScore < 80, `${diff} level ${lvl} sloppy taps must fail (<80%), got ${sloppyScore}`);
  });
}
console.log('✅ All 34 rhythm levels pass on-metronome and fail off-metronome');

// 4. Instrumento equivocado califica 0 ese golpe y coherencia de getMetronomeFeedback
{
  const beatMs = 600;
  const pattern = rhythmPatterns[9]; // 2 golpes: kick, clap
  const mixedInstrument = [
    { time: beatMs, instrument: 'kick' as const },
    { time: 2 * beatMs, instrument: 'kick' as const }, // equivocado (debía ser clap)
  ];
  assert(evaluateMetronomeTaps(pattern, mixedInstrument, beatMs) === 50, '1/2 wrong instrument must score 50');

  assert(getMetronomeFeedback(15, beatMs).label === '¡Perfecto!', '15ms -> Perfecto');
  assert(getMetronomeFeedback(90, beatMs).label === '¡Bien!', '90ms -> Bien');
  assert(getMetronomeFeedback(170, beatMs).label === '¡A tiempo!', '170ms -> A tiempo');
  assert(getMetronomeFeedback(260, beatMs).label === '¡A destiempo!', '260ms -> A destiempo');
}
// 5. Teléfono lento: un golpe exacto que la app atiende 1,5 s tarde sigue siendo exacto
{
  assert(resolveTapMoment(10000, 11500) === 10000, 'must use the moment the finger touched the screen');
  for (const invalid of [undefined, NaN, 0, 99999, 1000]) {
    assert(resolveTapMoment(invalid, 11500) === 11500, `${invalid} is not a usable timestamp`);
  }
}
// 6. Ajuste por teléfono: corrige un desfase constante; ni premia el desorden ni acepta el contratiempo
{
  const beatMs = 600;
  assert(computeTimingBias([-90, -85, -95], beatMs) === 0, 'too few taps must not adjust anything');
  const steady = [-55, -48, -62, -50, -57, -45, -53, -51];
  const bias = computeTimingBias(steady, beatMs);
  assert(Math.abs(bias + 52) < 3, `steady early taps must be learned, got ${bias}`);
  assert(
    steady.every((d) => getMetronomeFeedback(adjustDeviation(d, bias, beatMs), beatMs).label === '¡Perfecto!'),
    'steady taps become perfect'
  );
  assert(computeTimingBias([-200, 150, -40, 210, -170, 90, 20, -120], beatMs) === 0, 'scattered taps must not adjust');

  // Nunca perdona: en cualquier tempo y con el ajuste al máximo, un golpe que reprobaba sigue valiendo lo mismo
  for (const bpm of [80, 100, 130, 200, 290]) {
    const beat = (60 / bpm) * 1000;
    for (const extreme of [-500, 500]) {
      const maxBias = computeTimingBias(Array(12).fill(extreme), beat);
      for (let d = -Math.floor(beat / 2); d <= beat / 2; d++) {
        const real = scoreMetronomeDeviation(d, beat);
        const adjusted = scoreMetronomeDeviation(adjustDeviation(d, maxBias, beat), beat);
        assert(adjusted >= real, `${bpm} BPM, ${d}ms: the adjustment must never hurt`);
        if (real < 80) assert(adjusted === real, `${bpm} BPM, ${d}ms: a failing tap must keep its score`);
      }
    }
  }
  assert(!isLearnableTap(200, beatMs) && !isLearnableTap(-290, beatMs), 'late or off-beat taps must not be learned');
}
console.log('🎉 ALL Metronome-Anchor Rhythm Tests Passed!');
