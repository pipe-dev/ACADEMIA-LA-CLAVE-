'use client';
// Tiempo real de práctica del día: decide cuándo se puede encender la racha
import { useEffect } from 'react';
import { isMicActiveGlobal } from './micEvents';
import { getLocalCalendarDate } from './streakPrompt';

export const STREAK_PRACTICE_KEY = 'laclave_streak_practice_v1';
export const STREAK_MIN_PRACTICE_SECONDS = 5 * 60;

export function getPracticeSecondsToday(): number {
  try {
    const saved = JSON.parse(localStorage.getItem(STREAK_PRACTICE_KEY) || 'null');
    const seconds = saved?.date === getLocalCalendarDate() ? Number(saved.seconds) : 0;
    return Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  } catch {
    return 0;
  }
}

export function hasPracticedForStreak(): boolean {
  return getPracticeSecondsToday() >= STREAK_MIN_PRACTICE_SECONDS;
}

/** Formato m:ss del tiempo practicado hoy, sin pasar del mínimo */
export function formatStreakPractice(): string {
  const seconds = Math.min(STREAK_MIN_PRACTICE_SECONDS, getPracticeSecondsToday());
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

let activities = 0;

/** Ejercicios sin micrófono (video, ritmo, respiración, escalas, karaoke con micrófono apagado) que cuentan como práctica */
export function usePracticeActivity(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    activities++;
    return () => {
      activities--;
    };
  }, [active]);
}

/** Verdadero si ahora mismo hay un ejercicio en marcha o el micrófono abierto, con la app a la vista */
export function isPracticingNow(): boolean {
  return document.visibilityState === 'visible' && (activities > 0 || isMicActiveGlobal());
}

/** Suma un segundo si ahora mismo se está practicando; devuelve true justo al completar los 5 minutos */
export function tickPracticeSecond(): boolean {
  if (!isPracticingNow()) return false;
  const seconds = getPracticeSecondsToday() + 1;
  try {
    localStorage.setItem(STREAK_PRACTICE_KEY, JSON.stringify({ date: getLocalCalendarDate(), seconds }));
  } catch {
    return false;
  }
  return seconds === STREAK_MIN_PRACTICE_SECONDS;
}
