import { useState, useRef, useCallback, useEffect } from 'react';
import { ComboTextItem } from './practicaTypes';

// Se mide en tiempo y no en cuadros: a 120 Hz se puntuaba el doble y a 30 cuadros por segundo, la mitad
const HIT_STEP_MS = 1000 / 12;
const MISS_TOLERANCE_MS = 460;
const MAX_FRAME_MS = HIT_STEP_MS;

export function useKaraokeScoring() {
  const [score, setScore] = useState<number>(0);
  const [comboCount, setComboCount] = useState<number>(0);
  const [multiplier, setMultiplier] = useState<number>(1);
  const [comboTexts, setComboTexts] = useState<ComboTextItem[]>([]);
  const [earnedStars, setEarnedStars] = useState<number>(0);

  const hitMsRef = useRef<number>(0);
  const missMsRef = useRef<number>(0);
  const lastFrameAtRef = useRef<number>(0);
  const maxComboRef = useRef<number>(0);
  const comboIdCounter = useRef<number>(0);
  const scoreRef = useRef<number>(0);
  const comboTimeoutsRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    scoreRef.current = score;
  }, [score]);

  useEffect(() => {
    return () => {
      comboTimeoutsRef.current.forEach(clearTimeout);
      comboTimeoutsRef.current = [];
    };
  }, []);

  const handleHitUpdate = useCallback((isHit: boolean) => {
    const now = performance.now();
    const frameMs = Math.min(MAX_FRAME_MS, now - lastFrameAtRef.current);
    lastFrameAtRef.current = now;

    if (isHit) {
      missMsRef.current = 0;
      hitMsRef.current += frameMs;

      // Cada ~83 ms de afinación sostenida
      if (hitMsRef.current >= HIT_STEP_MS) {
        hitMsRef.current -= HIT_STEP_MS;

        setComboCount((prev) => {
          const nextCombo = prev + 1;
          if (nextCombo > maxComboRef.current) {
            maxComboRef.current = nextCombo;
          }

          let newMult = 1;
          let comboMsg = '';

          if (nextCombo >= 35) {
            newMult = 4;
            comboMsg = '¡RAYO! x4 ⚡';
          } else if (nextCombo >= 18) {
            newMult = 3;
            comboMsg = '¡Racha x3! ⚡';
          } else if (nextCombo >= 6) {
            newMult = 2;
            comboMsg = '¡Genial! x2';
          }

          if (newMult !== multiplier) {
            setMultiplier(newMult);
          }

          if (
            comboMsg &&
            (nextCombo === 6 ||
              nextCombo === 18 ||
              nextCombo === 35 ||
              nextCombo % 20 === 0)
          ) {
            const id = ++comboIdCounter.current;
            setComboTexts((curr) => [
              ...curr.slice(-2),
              { id, text: comboMsg, color: 'text-amber-300' }
            ]);
            const timeoutId = setTimeout(() => {
              setComboTexts((curr) => curr.filter((t) => t.id !== id));
            }, 1400);
            comboTimeoutsRef.current.push(timeoutId);
          }

          return nextCombo;
        });

        setScore((prev) => prev + 12 * multiplier);
      }
    } else {
      missMsRef.current += frameMs;
      // Tolerancia: La racha se mantiene durante pausas de respiración cortas
      if (missMsRef.current > MISS_TOLERANCE_MS) {
        hitMsRef.current = 0;
        setComboCount(0);
        if (multiplier !== 1) {
          setMultiplier(1);
        }
      }
    }
  }, [multiplier]);

  const resetScoring = useCallback(() => {
    comboTimeoutsRef.current.forEach(clearTimeout);
    comboTimeoutsRef.current = [];
    setScore(0);
    setComboCount(0);
    setMultiplier(1);
    setComboTexts([]);
    hitMsRef.current = 0;
    missMsRef.current = 0;
    maxComboRef.current = 0;
  }, []);

  const calculateStars = useCallback((finalScore: number) => {
    const stars =
      finalScore >= 3000
        ? 5
        : finalScore >= 1800
        ? 4
        : finalScore >= 900
        ? 3
        : finalScore >= 300
        ? 2
        : 1;
    setEarnedStars(stars);
    return stars;
  }, []);

  return {
    score,
    setScore,
    comboCount,
    setComboCount,
    multiplier,
    comboTexts,
    earnedStars,
    setEarnedStars,
    scoreRef,
    maxComboRef,
    handleHitUpdate,
    resetScoring,
    calculateStars
  };
}
