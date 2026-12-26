import { useState, useEffect, useRef, useCallback, useMemo, startTransition } from 'react';
import { voicePlayback } from '../../utils/voicePlaybackService';
import { audioService } from '../../utils/audioService';
import { usePracticeActivity } from '../../utils/practiceTime';
import {
  RhythmPatternItem,
  RhythmPhase,
  FloatingFeedbackText,
  UserTapRecord,
  RhythmBallController,
} from './rhythmTypes';
import {
  evaluateMetronomeTaps,
  getMetronomeFeedback,
  resolveTapMoment,
} from './rhythmScoring';
import { adjustDeviation, computeTimingBias, isLearnableTap, loadTimingSamples, saveTimingSamples } from './timingCalibration';

interface UseRhythmEngineParams {
  pattern: RhythmPatternItem[];
  bpm: number;
  onSuccess: (score: number) => void;
  onFail?: (score?: number) => void;
  autoStart?: boolean;
}

interface JumpProgress {
  startMs: number;
  fromX: number;
  fromY: number;
  toX: number;
}

// Los sonidos se programan con antelación en el reloj del audio: un atasco de la pantalla no los retrasa
const LOOKAHEAD_MS = 120;
const JUMP_DURATION_MS = 520;

// Retraso entre que el audio se programa y se oye (alto con audífonos Bluetooth). 0 si el navegador no lo informa.
function getOutputLatencyMs(ctx: AudioContext | null | undefined): number {
  const seconds = ctx ? ctx.outputLatency || ctx.baseLatency || 0 : 0;
  return Number.isFinite(seconds) ? Math.min(400, Math.max(0, seconds * 1000)) : 0;
}

/**
 * Convierte la hora de la pantalla en la del audio. `currentTime` avanza a saltos (grandes en teléfonos modestos):
 * se usa la lectura más adelantada, que es la real, para que los pulsos no bailen unos ms entre sí.
 */
function toAudioTime(clock: { ctx: AudioContext | null; offset: number }, ctx: AudioContext, perfMs: number): number {
  const reading = ctx.currentTime - performance.now() / 1000;
  const stalled = clock.ctx === ctx && clock.offset - reading > 0.1;
  clock.offset = clock.ctx !== ctx || stalled ? reading : Math.max(clock.offset - 0.0005, reading);
  clock.ctx = ctx;
  return Math.max(ctx.currentTime, perfMs / 1000 + clock.offset);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function sampleMidAirPosition(jump: JumpProgress, now: number): { x: number; y: number } {
  const u = Math.min(1, Math.max(0, (now - jump.startMs) / JUMP_DURATION_MS));
  if (u < 0.42) {
    const p = u / 0.42;
    return {
      x: lerp(jump.fromX, jump.toX, p * 0.58),
      y: lerp(jump.fromY, -155, p),
    };
  }
  if (u < 0.72) {
    const p = (u - 0.42) / 0.3;
    return {
      x: lerp(jump.fromX, jump.toX, 0.58 + p * 0.36),
      y: lerp(-155, 4, p),
    };
  }
  if (u < 0.86) {
    const p = (u - 0.72) / 0.14;
    return {
      x: lerp(jump.fromX, jump.toX, 0.94 + p * 0.06),
      y: lerp(4, -4, p),
    };
  }
  const p = (u - 0.86) / 0.14;
  return {
    x: jump.toX,
    y: lerp(-4, 0, p),
  };
}

export function useRhythmEngine({
  pattern,
  bpm,
  onSuccess,
  onFail,
  autoStart = true,
}: UseRhythmEngineParams) {
  const [phase, setPhase] = useState<RhythmPhase>('guide');
  usePracticeActivity(phase === 'playing');
  const [score, setScore] = useState<number>(0);
  const [floatingTexts, setFloatingTexts] = useState<FloatingFeedbackText[]>([]);
  const [combo, setCombo] = useState<number>(0);
  const [countInNumber, setCountInNumber] = useState<number | null>(null);

  const phaseRef = useRef<RhythmPhase>('guide');
  const onSuccessRef = useRef(onSuccess);
  const onFailRef = useRef(onFail);

  useEffect(() => {
    onSuccessRef.current = onSuccess;
    onFailRef.current = onFail;
  }, [onSuccess, onFail]);

  const ballElRef = useRef<HTMLDivElement | null>(null);
  const ballAnimRef = useRef<Animation | null>(null);
  const pendingBallActionRef = useRef<(() => void) | null>(null);
  const jumpProgressRef = useRef<JumpProgress | null>(null);

  const runBallWaapi = useCallback(
    (
      keyframes: Keyframe[],
      options: KeyframeAnimationOptions,
      fallbackTransform: string,
      onComplete?: () => void
    ) => {
      const el = ballElRef.current;
      if (!el) return null;

      if (ballAnimRef.current) {
        ballAnimRef.current.onfinish = null;
        ballAnimRef.current.cancel();
        ballAnimRef.current = null;
      }

      if (typeof el.animate !== 'function') {
        el.style.transform = fallbackTransform;
        onComplete?.();
        return null;
      }

      const anim = el.animate(keyframes, options);
      ballAnimRef.current = anim;
      if (onComplete) {
        anim.onfinish = () => {
          if (ballAnimRef.current === anim) {
            onComplete();
          }
        };
      }
      return anim;
    },
    []
  );

  const ballControls = useMemo<RhythmBallController>(() => {
    const startHoverLoop = () => {
      runBallWaapi(
        [
          { transform: 'translate3d(0px, -94px, 0) scale3d(1, 1, 1) rotate(0deg)' },
          { transform: 'translate3d(0px, -86px, 0) scale3d(1.025, 0.975, 1) rotate(0deg)' },
        ],
        {
          duration: 1100,
          direction: 'alternate',
          iterations: Infinity,
          easing: 'ease-in-out',
        },
        'translate3d(0px, -90px, 0)'
      );
    };

    const controller: RhythmBallController = {
      attach: (el) => {
        ballElRef.current = el;
        if (!el) {
          if (ballAnimRef.current) {
            ballAnimRef.current.onfinish = null;
            ballAnimRef.current.cancel();
            ballAnimRef.current = null;
          }
          return;
        }
        if (pendingBallActionRef.current) {
          const action = pendingBallActionRef.current;
          pendingBallActionRef.current = null;
          action();
        }
      },
      hoverCenter: (fromX = 0, fromY = -90) => {
        jumpProgressRef.current = null;
        const exec = () => {
          if (Math.abs(fromX) > 2 || Math.abs(fromY + 90) > 20) {
            runBallWaapi(
              [
                { transform: `translate3d(${fromX}px, ${fromY}px, 0) scale3d(1, 1, 1) rotate(0deg)` },
                { transform: 'translate3d(0px, -94px, 0) scale3d(1, 1, 1) rotate(0deg)' },
              ],
              {
                duration: 320,
                easing: 'cubic-bezier(0.25, 1, 0.5, 1)',
                fill: 'forwards',
              },
              'translate3d(0px, -90px, 0)',
              startHoverLoop
            );
          } else {
            startHoverLoop();
          }
        };
        if (!ballElRef.current) {
          pendingBallActionRef.current = exec;
          return;
        }
        exec();
      },
      countInPulse: () => {
        jumpProgressRef.current = null;
        const exec = () => {
          runBallWaapi(
            [
              { offset: 0, transform: 'translate3d(0px, -90px, 0) scale3d(1, 1, 1) rotate(0deg)' },
              { offset: 0.45, transform: 'translate3d(0px, -112px, 0) scale3d(0.96, 1.06, 1) rotate(0deg)' },
              { offset: 0.78, transform: 'translate3d(0px, -90px, 0) scale3d(1.03, 0.97, 1) rotate(0deg)' },
              { offset: 1, transform: 'translate3d(0px, -90px, 0) scale3d(1, 1, 1) rotate(0deg)' },
            ],
            { duration: 280, easing: 'ease-in-out', fill: 'forwards' },
            'translate3d(0px, -90px, 0)'
          );
        };
        if (!ballElRef.current) {
          pendingBallActionRef.current = exec;
          return;
        }
        exec();
      },
      jumpTo: (target, fromX, fromY) => {
        const targetX = target === 'kick' ? -105 : 105;
        const tilt = target === 'kick' ? -8 : 8;
        const midX = lerp(fromX, targetX, 0.58);
        const landX = lerp(fromX, targetX, 0.94);

        const exec = () => {
          runBallWaapi(
            [
              {
                offset: 0,
                transform: `translate3d(${fromX}px, ${fromY}px, 0) scale3d(1, 1, 1) rotate(0deg)`,
                easing: 'ease-in-out',
              },
              {
                offset: 0.42,
                transform: `translate3d(${midX}px, -155px, 0) scale3d(0.94, 1.1, 1) rotate(${tilt}deg)`,
                easing: 'ease-in',
              },
              {
                offset: 0.72,
                transform: `translate3d(${landX}px, 4px, 0) scale3d(1.18, 0.82, 1) rotate(${tilt * 0.4}deg)`,
                easing: 'ease-out',
              },
              {
                offset: 0.86,
                transform: `translate3d(${targetX}px, -4px, 0) scale3d(0.97, 1.04, 1) rotate(0deg)`,
                easing: 'ease-in-out',
              },
              {
                offset: 1,
                transform: `translate3d(${targetX}px, 0px, 0) scale3d(1, 1, 1) rotate(0deg)`,
              },
            ],
            { duration: JUMP_DURATION_MS, fill: 'forwards' },
            `translate3d(${targetX}px, 0px, 0)`
          );
        };
        if (!ballElRef.current) {
          pendingBallActionRef.current = exec;
          return;
        }
        exec();
      },
      celebrate: (fromX, fromY) => {
        jumpProgressRef.current = null;
        const exec = () => {
          runBallWaapi(
            [
              { offset: 0, transform: `translate3d(${fromX}px, ${fromY}px, 0) scale3d(1, 1, 1) rotate(0deg)` },
              { offset: 0.45, transform: 'translate3d(0px, -135px, 0) scale3d(0.95, 1.08, 1) rotate(0deg)' },
              { offset: 0.78, transform: 'translate3d(0px, -90px, 0) scale3d(1.05, 0.96, 1) rotate(0deg)' },
              { offset: 1, transform: 'translate3d(0px, -90px, 0) scale3d(1, 1, 1) rotate(0deg)' },
            ],
            { duration: 600, easing: 'ease-in-out', fill: 'forwards' },
            'translate3d(0px, -90px, 0)'
          );
        };
        if (!ballElRef.current) {
          pendingBallActionRef.current = exec;
          return;
        }
        exec();
      },
      rest: (fromX, fromY) => {
        jumpProgressRef.current = null;
        const exec = () => {
          runBallWaapi(
            [
              { transform: `translate3d(${fromX}px, ${fromY}px, 0) scale3d(1, 1, 1) rotate(0deg)` },
              { transform: 'translate3d(0px, -90px, 0) scale3d(1, 1, 1) rotate(0deg)' },
            ],
            { duration: 320, easing: 'ease-out', fill: 'forwards' },
            'translate3d(0px, -90px, 0)'
          );
        };
        if (!ballElRef.current) {
          pendingBallActionRef.current = exec;
          return;
        }
        exec();
      },
    };
    return controller;
  }, [runBallWaapi]);

  const currentYRef = useRef<number>(-90);
  const currentXRef = useRef<number>(0);

  const floatingIdRef = useRef(0);
  const userTapsRef = useRef<UserTapRecord[]>([]);
  const audioClockRef = useRef<{ ctx: AudioContext | null; offset: number }>({ ctx: null, offset: 0 });
  // Desfase propio de este teléfono, aprendido de los golpes anteriores. Fijo durante cada intento
  const timingRef = useRef<{ headphones: boolean; samples: number[]; bias: number }>({ headphones: false, samples: [], bias: 0 });
  const timeoutsRef = useRef<NodeJS.Timeout[]>([]);
  const finishExerciseRef = useRef<() => void>(() => {});

  const isRunningRef = useRef(false);
  const currentBeatRef = useRef(0);
  const exerciseStartTimeRef = useRef(0);
  const playPhaseStartTimeRef = useRef(0);
  const tickBeatRef = useRef<() => void>(() => {});
  const metronomeTimerRef = useRef<NodeJS.Timeout | null>(null);
  const guideScheduleTimersRef = useRef<NodeJS.Timeout[]>([]);
  const finishTimerRef = useRef<NodeJS.Timeout | null>(null);

  const beatMs = (60 / bpm) * 1000;
  const maxPatternTime = pattern.length > 0 ? Math.max(...pattern.map((p) => p.time), 1000) : 2000;
  const patternBars = Math.max(1, Math.ceil((maxPatternTime + beatMs * 0.5) / (4 * beatMs)));

  const addFloating = useCallback((text: string, color: string, side: 'left' | 'right') => {
    const id = ++floatingIdRef.current;
    setFloatingTexts((prev) => [...prev.slice(-3), { id, text, color, side }]);
    const timer = setTimeout(() => {
      setFloatingTexts((prev) => prev.filter((t) => t.id !== id));
    }, 900);
    timeoutsRef.current.push(timer);
  }, []);

  const triggerBallJump = useCallback(
    (target: 'center' | 'kick' | 'clap') => {
      if (target === 'center') {
        const fromX = currentXRef.current;
        const fromY = currentYRef.current;
        currentYRef.current = -90;
        currentXRef.current = 0;
        ballControls.hoverCenter(fromX, fromY);
        return;
      }

      const targetX = target === 'kick' ? -105 : 105;
      const now = performance.now();
      let startX = currentXRef.current;
      let startY = currentYRef.current;

      if (jumpProgressRef.current && now - jumpProgressRef.current.startMs < JUMP_DURATION_MS) {
        const pos = sampleMidAirPosition(jumpProgressRef.current, now);
        startX = pos.x;
        startY = pos.y;
      }

      currentYRef.current = 0;
      currentXRef.current = targetX;
      jumpProgressRef.current = {
        startMs: now,
        fromX: startX,
        fromY: startY,
        toX: targetX,
      };
      ballControls.jumpTo(target, startX, startY);
    },
    [ballControls]
  );

  const startExercise = useCallback(() => {
    isRunningRef.current = false;
    if (metronomeTimerRef.current) clearTimeout(metronomeTimerRef.current);
    if (finishTimerRef.current) clearTimeout(finishTimerRef.current);
    finishTimerRef.current = null;
    guideScheduleTimersRef.current.forEach(clearTimeout);
    guideScheduleTimersRef.current = [];
    timeoutsRef.current.forEach(clearTimeout);
    timeoutsRef.current = [];

    voicePlayback.warmupRhythmPercussion();

    phaseRef.current = 'guide';
    setPhase('guide');
    setCountInNumber(1);
    setScore(0);
    setCombo(0);
    setFloatingTexts([]);
    userTapsRef.current = [];
    const headphones = audioService.isUsingHeadphones();
    const samples = loadTimingSamples(headphones);
    timingRef.current = { headphones, samples, bias: computeTimingBias(samples, beatMs) };
    currentXRef.current = 0;
    currentYRef.current = -90;
    triggerBallJump('center');

    const countInBeats = 4;
    const guideBeats = patternBars * 4;
    const playStartBeat = countInBeats + guideBeats;

    isRunningRef.current = true;
    currentBeatRef.current = 0;
    exerciseStartTimeRef.current = performance.now();
    playPhaseStartTimeRef.current = exerciseStartTimeRef.current + playStartBeat * beatMs;

    const leapLeadMs = 374;

    pattern.forEach((hit) => {
      const audioTime = countInBeats * beatMs + hit.time;
      const launchTime = Math.max(0, audioTime - leapLeadMs);

      const leapTimer = setTimeout(() => {
        if (!isRunningRef.current) return;
        triggerBallJump(hit.instrument);
      }, launchTime);
      guideScheduleTimersRef.current.push(leapTimer);

      const hitWakeDelay = Math.max(0, audioTime - LOOKAHEAD_MS);
      const hitTimer = setTimeout(() => {
        if (!isRunningRef.current) return;
        const remainingMs = Math.max(0, exerciseStartTimeRef.current + audioTime - performance.now());
        const ctx = voicePlayback.getRhythmContext();
        const scheduledCtxTime =
          ctx && ctx.state === 'running' && remainingMs > 0 && remainingMs <= LOOKAHEAD_MS + 20
            ? toAudioTime(audioClockRef.current, ctx, exerciseStartTimeRef.current + audioTime)
            : undefined;
        if (hit.instrument === 'kick') {
          voicePlayback.playKick(scheduledCtxTime);
        } else {
          voicePlayback.playClap(scheduledCtxTime);
        }
      }, hitWakeDelay);
      guideScheduleTimersRef.current.push(hitTimer);
    });

    const applyVisualForBeat = (beat: number) => {
      if (!isRunningRef.current) return;
      if (beat < countInBeats) {
        setCountInNumber(beat + 1);
        if (beat < countInBeats - 1) {
          ballControls.countInPulse();
        }
      } else if (beat === countInBeats) {
        setCountInNumber(null);
      } else if (beat === playStartBeat) {
        phaseRef.current = 'playing';
        setPhase('playing');
        triggerBallJump('center');
        audioService.playSoftDing(voicePlayback.getRhythmContext());
      }
    };

    const tickBeat = () => {
      if (!isRunningRef.current) return;
      if (phaseRef.current === 'playing') {
        // Tras un bloqueo del navegador, saltar los pulsos atrasados en vez de tocarlos en ráfaga
        const elapsedBeats = (performance.now() - exerciseStartTimeRef.current) / beatMs;
        if (elapsedBeats - currentBeatRef.current > 1) {
          currentBeatRef.current = Math.ceil(elapsedBeats);
        }
      }
      const beat = currentBeatRef.current;
      const targetPerfTime = exerciseStartTimeRef.current + beat * beatMs;
      const remainingMs = Math.max(0, targetPerfTime - performance.now());
      if (phaseRef.current === 'playing' && remainingMs > LOOKAHEAD_MS + 20) {
        metronomeTimerRef.current = setTimeout(tickBeat, remainingMs - LOOKAHEAD_MS);
        return;
      }
      const ctx = voicePlayback.getRhythmContext();
      const scheduledCtxTime =
        ctx && ctx.state === 'running' && remainingMs > 0 && remainingMs <= LOOKAHEAD_MS + 20
          ? toAudioTime(audioClockRef.current, ctx, targetPerfTime)
          : undefined;

      voicePlayback.playMetronomeTick(scheduledCtxTime);

      if (remainingMs > 4 && (beat <= countInBeats || beat === playStartBeat)) {
        const visualTimer = setTimeout(() => applyVisualForBeat(beat), remainingMs);
        guideScheduleTimersRef.current.push(visualTimer);
      } else if (beat <= countInBeats || beat === playStartBeat) {
        applyVisualForBeat(beat);
      }

      // Metronome runs continuously in 'playing'; exercise concludes when user finishes tapping the pattern
      currentBeatRef.current++;
      const nextTime = exerciseStartTimeRef.current + currentBeatRef.current * beatMs;
      const delay = Math.max(0, nextTime - LOOKAHEAD_MS - performance.now());
      metronomeTimerRef.current = setTimeout(tickBeat, delay);
    };

    tickBeatRef.current = tickBeat;
    tickBeat();
  }, [ballControls, beatMs, pattern, patternBars, triggerBallJump]);

  const finishExercise = useCallback(() => {
    isRunningRef.current = false;
    if (metronomeTimerRef.current) clearTimeout(metronomeTimerRef.current);
    if (finishTimerRef.current) clearTimeout(finishTimerRef.current);
    finishTimerRef.current = null;
    guideScheduleTimersRef.current.forEach(clearTimeout);
    guideScheduleTimersRef.current = [];

    const fromX = currentXRef.current;
    const fromY = currentYRef.current;
    currentXRef.current = 0;
    currentYRef.current = -90;

    phaseRef.current = 'results';
    setPhase('results');
    setCountInNumber(null);

    const taps = userTapsRef.current;
    if (taps.length > 0) saveTimingSamples(timingRef.current.headphones, timingRef.current.samples);
    if (taps.length === 0) {
      setScore(0);
      ballControls.rest(fromX, fromY);
      audioService.playSadDefeatSound();
      if (onFailRef.current) {
        onFailRef.current(0);
      }
      return;
    }

    // Se aprueba o reprueba con los tiempos reales; el ajuste del teléfono solo mejora la nota de quien ya aprobó
    const realScore = evaluateMetronomeTaps(
      pattern,
      taps.map((tap) => ({ ...tap, deviationMs: tap.realDeviationMs ?? tap.deviationMs })),
      beatMs
    );
    const finalScore = realScore < 80 ? realScore : evaluateMetronomeTaps(pattern, taps, beatMs);
    setScore(finalScore);

    if (finalScore >= 80) {
      ballControls.celebrate(fromX, fromY);
      const successTimer = setTimeout(() => onSuccessRef.current(finalScore), 750);
      timeoutsRef.current.push(successTimer);
    } else {
      ballControls.rest(fromX, fromY);
      audioService.playSadDefeatSound();
      if (onFailRef.current) {
        onFailRef.current(finalScore);
      }
    }
  }, [ballControls, beatMs, pattern]);

  useEffect(() => {
    finishExerciseRef.current = finishExercise;
  }, [finishExercise]);

  useEffect(() => {
    if (autoStart) {
      startExercise();
    }
    return () => {
      isRunningRef.current = false;
      if (metronomeTimerRef.current) clearTimeout(metronomeTimerRef.current);
      if (finishTimerRef.current) clearTimeout(finishTimerRef.current);
      guideScheduleTimersRef.current.forEach(clearTimeout);
      timeoutsRef.current.forEach(clearTimeout);
      voicePlayback.releaseRhythmContext();
    };
  }, [autoStart, startExercise]);

  // Con la app en segundo plano el navegador congela los timers y al volver sonarían todos juntos.
  // Jugando: el metrónomo calla mientras no se ve y sigue en su misma rejilla. En la guía: se repite completa.
  useEffect(() => {
    let interrupted: 'guide' | 'playing' | null = null;
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (!isRunningRef.current) return;
        if (metronomeTimerRef.current) clearTimeout(metronomeTimerRef.current);
        if (phaseRef.current === 'playing') {
          interrupted = 'playing';
        } else if (phaseRef.current === 'guide') {
          interrupted = 'guide';
          guideScheduleTimersRef.current.forEach(clearTimeout);
          guideScheduleTimersRef.current = [];
        }
        return;
      }
      const resume = interrupted;
      interrupted = null;
      if (!resume || !isRunningRef.current) return;
      if (resume === 'guide') startExercise();
      else tickBeatRef.current();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [startExercise]);

  const handleTap = useCallback(
    (instrument: 'kick' | 'clap', eventTimeStamp?: number) => {
      if (phaseRef.current !== 'playing' || !isRunningRef.current) return;
      if (userTapsRef.current.length >= pattern.length) return;

      const tappedAt = resolveTapMoment(eventTimeStamp, performance.now());

      // Primero el sonido, que es lo que el alumno espera oír al tocar; lo visual va después
      if (instrument === 'kick') {
        voicePlayback.playKick();
      } else {
        voicePlayback.playClap();
      }
      triggerBallJump(instrument);

      // El alumno sigue el pulso que oye, que llega más tarde que el programado: se descuenta ese retraso
      const latencyMs = getOutputLatencyMs(voicePlayback.getRhythmContext());
      const tapTime = tappedAt - playPhaseStartTimeRef.current - latencyMs;

      const currentTapIndex = userTapsRef.current.length;
      const expectedHit = pattern[currentTapIndex];
      const nearestPulseIndex = Math.round(tapTime / beatMs);
      const nearestPulseTime = nearestPulseIndex * beatMs;
      const offsetMs = tapTime - nearestPulseTime;
      const deviationMs = adjustDeviation(offsetMs, timingRef.current.bias, beatMs);
      if (isLearnableTap(offsetMs, beatMs)) timingRef.current.samples.push(offsetMs);
      const isCorrectInstrument = Boolean(expectedHit && instrument === expectedHit.instrument);

      userTapsRef.current.push({
        time: tapTime,
        instrument,
        pulseIndex: nearestPulseIndex,
        deviationMs,
        realDeviationMs: Math.abs(offsetMs),
      });

      const side = instrument === 'kick' ? 'left' : 'right';
      const roundedDiff = Math.round(deviationMs);

      // Transición: si llega otro golpe, React lo atiende antes que dibujar estos textos
      startTransition(() => {
        if (!isCorrectInstrument) {
          const expectedName = expectedHit?.instrument === 'kick' ? 'Bombo' : 'Palmas';
          addFloating(`¡Era ${expectedName}!`, 'text-rose-400', side);
          setCombo(0);
        } else {
          const fb = getMetronomeFeedback(deviationMs, beatMs);
          addFloating(`${fb.label} ±${roundedDiff}ms`, fb.color, side);
          if (fb.keepsCombo) {
            setCombo((prev) => prev + 1);
          } else if (fb.label === '¡A destiempo!') {
            setCombo(0);
          }
        }
      });

      if (userTapsRef.current.length === pattern.length) {
        if (finishTimerRef.current) clearTimeout(finishTimerRef.current);
        finishTimerRef.current = setTimeout(() => {
          if (isRunningRef.current) {
            finishExerciseRef.current();
          }
        }, 400);
      }
    },
    [addFloating, beatMs, pattern, triggerBallJump]
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'a') {
        handleTap('kick', e.timeStamp);
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'd') {
        handleTap('clap', e.timeStamp);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleTap]);

  return {
    phase,
    score,
    floatingTexts,
    combo,
    countInNumber,
    ballControls,
    handleTap,
    startExercise,
  };
}
