'use client';

type StreakListener = () => void;
const listeners = new Set<StreakListener>();

export const STREAK_CLAIMED_KEY = 'laclave_streak_claimed_date';
export const LEGACY_STREAK_KEY = 'laclave_last_streak_date';
export const STREAK_FREEZES_KEY = 'laclave_streak_freezes';
export const STREAK_FREEZE_PRICE = 100;
export const MAX_STREAK_FREEZES = 2;

export function getStoredStreakFreezes(): number {
  try {
    if (typeof window === 'undefined') return 0;
    const raw = parseInt(localStorage.getItem(STREAK_FREEZES_KEY) || '0', 10);
    return Number.isFinite(raw) ? Math.min(MAX_STREAK_FREEZES, Math.max(0, raw)) : 0;
  } catch {
    return 0;
  }
}

export function setStoredStreakFreezes(count: number): void {
  try {
    if (typeof window === 'undefined') return;
    const clamped = Math.min(MAX_STREAK_FREEZES, Math.max(0, Math.round(count)));
    localStorage.setItem(STREAK_FREEZES_KEY, String(clamped));
  } catch {}
}

// Fecha local YYYY-MM-DD del dispositivo (se reinicia estrictamente a las 12:00 a.m. local, no UTC)
export function getLocalCalendarDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Fecha local de ayer YYYY-MM-DD para validar incremento real de racha
export function getYesterdayCalendarDate(): string {
  return getPastCalendarDate(1);
}

function getPastCalendarDate(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Alias de retrocompatibilidad exacta
export const getTodayStr = getLocalCalendarDate;

export function isStreakLitToday(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const today = getLocalCalendarDate();
    const claimed = localStorage.getItem(STREAK_CLAIMED_KEY) || localStorage.getItem(LEGACY_STREAK_KEY);
    return claimed === today;
  } catch {
    return false;
  }
}

// Función atómica para reclamar racha diaria con validación estricta de continuidad y soporte de Protector de Racha
export function claimDailyStreakAtomic(currentStreak: number): {
  updated: boolean;
  newStreak: number;
  freezeUsed?: boolean;
} {
  const today = getLocalCalendarDate();
  const lastClaimed = typeof window !== 'undefined'
    ? (localStorage.getItem(STREAK_CLAIMED_KEY) || localStorage.getItem(LEGACY_STREAK_KEY))
    : null;

  // Si ya se reclamó hoy en hora local, no permitir duplicar
  if (lastClaimed === today) {
    return { updated: false, newStreak: currentStreak };
  }

  // Guardado síncrono atómico previo a cualquier actualización de UI
  try {
    localStorage.setItem(STREAK_CLAIMED_KEY, today);
    localStorage.setItem(LEGACY_STREAK_KEY, today);
  } catch {}

  const yesterday = getYesterdayCalendarDate();
  // Si reclamó ayer, suma +1. Si faltó exactamente un día y tiene Protector de Racha activo, consume 1 y preserva racha.
  if (lastClaimed === yesterday) {
    return { updated: true, newStreak: currentStreak + 1 };
  }

  const freezes = getStoredStreakFreezes();
  if (lastClaimed === getPastCalendarDate(2) && currentStreak > 0 && freezes > 0) {
    setStoredStreakFreezes(freezes - 1);
    return { updated: true, newStreak: currentStreak + 1, freezeUsed: true };
  }

  return { updated: true, newStreak: 1 };
}

// Notifica que una acción significativa terminó (lección, juego, karaoke...)
export function emitStreakEligibleAction(): void {
  listeners.forEach((l) => {
    try {
      l();
    } catch (e) {
      console.warn('[StreakPrompt] Listener error:', e);
    }
  });
}

export function subscribeStreakEligibleAction(listener: StreakListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const formatDays = (days: number): string => `${days} ${days === 1 ? 'día' : 'días'}`;
