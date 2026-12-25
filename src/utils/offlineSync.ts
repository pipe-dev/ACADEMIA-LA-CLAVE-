// offlineSync.ts - Servicio para Progreso Offline y Sincronización Automática
import { UserStats } from '../types';
import { INITIAL_UNITS, QUICK_SCALES, SOLFEGE_NOTES, SONGS_DATABASE, INITIAL_QUESTS } from '../data/academyData';
import { calculateLevelFromXP, getLifetimeXp } from './levelHelper';

export interface OfflineAction {
  id: string;
  type: 'LESSON_COMPLETE' | 'XP_EARNED' | 'STREAK_INCREMENT' | 'QUEST_PROGRESS' | 'PRACTICE_TIME';
  payload: any;
  timestamp: string;
}

export interface SyncResult {
  syncedCount: number;
  totalXpAdded: number;
  streakAdded: number;
  message: string;
}

const OFFLINE_QUEUE_KEY = 'laclave_offline_queue_v1';
const OFFLINE_CONTENT_CACHE_KEY = 'laclave_offline_content_v1';
const USER_STATS_KEY = 'laclave_user_stats_v6';
const UNITS_DATA_KEY = 'laclave_units_v8';

// 1. Service Worker Registration
export function registerServiceWorker() {
  if (typeof window === 'undefined') return;
  // Always unregister and delete all caches unconditionally
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const reg of registrations) {
        reg.unregister();
      }
    });
  }
  if ('caches' in window) {
    caches.keys().then((keys) => {
      for (const key of keys) {
        caches.delete(key);
      }
    });
  }
}

// 2. Queue offline progress when internet is unavailable
export function queueOfflineAction(action: Omit<OfflineAction, 'id' | 'timestamp'>): OfflineAction {
  const fullAction: OfflineAction = {
    ...action,
    id: 'offline_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
    timestamp: new Date().toISOString()
  };

  try {
    const existing = getOfflineQueue();
    existing.push(fullAction);
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(existing));
    
    // Dispatch local event so UI knows queue updated
    window.dispatchEvent(new CustomEvent('laclave-offline-queue-changed', { detail: { queueLength: existing.length } }));
  } catch (e) {
    console.error('Error al guardar acción offline:', e);
  }

  return fullAction;
}

export function getOfflineQueue(): OfflineAction[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function clearOfflineQueue() {
  localStorage.removeItem(OFFLINE_QUEUE_KEY);
  window.dispatchEvent(new CustomEvent('laclave-offline-queue-changed', { detail: { queueLength: 0 } }));
}

// 3. Pre-download & Cache 100% of academy content for Offline Use
export function cacheAllContentLocally(): { success: boolean; itemCount: number } {
  try {
    const bundle = {
      units: INITIAL_UNITS,
      scales: QUICK_SCALES,
      notes: SOLFEGE_NOTES,
      songs: SONGS_DATABASE,
      quests: INITIAL_QUESTS,
      cachedAt: new Date().toISOString()
    };

    localStorage.setItem(OFFLINE_CONTENT_CACHE_KEY, JSON.stringify(bundle));
    
    // Also ensure units and initial user stats exist in localStorage
    if (!localStorage.getItem(UNITS_DATA_KEY)) {
      localStorage.setItem(UNITS_DATA_KEY, JSON.stringify(INITIAL_UNITS));
    }
    
    return { success: true, itemCount: INITIAL_UNITS.length + QUICK_SCALES.length + SONGS_DATABASE.length };
  } catch (e) {
    console.error('Error al guardar contenido offline:', e);
    return { success: false, itemCount: 0 };
  }
}

export function isContentCachedLocally(): boolean {
  try {
    return !!localStorage.getItem(OFFLINE_CONTENT_CACHE_KEY);
  } catch {
    return false;
  }
}

// 4. Synchronize pending offline actions to main user profile
export function syncPendingOfflineProgress(currentStats: UserStats): { updatedStats: UserStats; syncResult: SyncResult | null } {
  const queue = getOfflineQueue();
  
  if (queue.length === 0) {
    return { updatedStats: currentStats, syncResult: null };
  }

  let totalXpAdded = 0;
  let streakAdded = 0;
  let lessonsCompletedCount = 0;
  let practiceMinutesAdded = 0;

  queue.forEach((action) => {
    // Evita doble conteo cuando el progreso ya fue aplicado al estado local al completar sin red
    if (action.payload?.appliedLocally) {
      return;
    }
    if (action.type === 'XP_EARNED') {
      totalXpAdded += action.payload.xp || 0;
    } else if (action.type === 'LESSON_COMPLETE') {
      totalXpAdded += action.payload.xpEarned || 0;
      lessonsCompletedCount += 1;
    } else if (action.type === 'STREAK_INCREMENT') {
      streakAdded += action.payload.amount || 1;
    } else if (action.type === 'PRACTICE_TIME') {
      practiceMinutesAdded += action.payload.minutes || 0;
      totalXpAdded += action.payload.xpEarned || 0;
    }
  });

  // Calcular estadísticas conservando el XP acumulado total real (no relativo al nivel)
  const newXp = (currentStats.xp || 0) + totalXpAdded;
  const lvl = calculateLevelFromXP(getLifetimeXp({ ...currentStats, xp: newXp }));
  const newStreak = Math.max(currentStats.streak || 0, (currentStats.streak || 0) + streakAdded);
  const newLessons = (currentStats.lessonsCompleted || 0) + lessonsCompletedCount;
  const newPracticeMins = (currentStats.practiceMinutes || 0) + practiceMinutesAdded;

  const updatedStats: UserStats = {
    ...currentStats,
    xp: newXp,
    maxXP: lvl.maxXP,
    level: lvl.level,
    levelTitle: lvl.levelTitle,
    streak: newStreak,
    lessonsCompleted: newLessons,
    practiceMinutes: newPracticeMins
  };

  // Persistir estado actualizado en storage si hubo delta pendiente
  if (totalXpAdded > 0 || streakAdded > 0 || lessonsCompletedCount > 0 || practiceMinutesAdded > 0) {
    try {
      localStorage.setItem(USER_STATS_KEY, JSON.stringify(updatedStats));
    } catch (e) {
      console.warn('Could not update user stats in storage:', e);
    }
  }

  const syncResult: SyncResult = {
    syncedCount: queue.length,
    totalXpAdded,
    streakAdded,
    message: totalXpAdded > 0
      ? `¡Sincronización Completa! Se sincronizaron ${queue.length} actividades offline (+${totalXpAdded} XP).`
      : `¡Sincronización Completa! Se respaldaron ${queue.length} actividades pendientes en la nube.`
  };

  // Clear queue and trigger immediate cloud push
  clearOfflineQueue();

  // Dispatch sync completion event
  window.dispatchEvent(new CustomEvent('laclave-sync-complete', { detail: syncResult }));
  window.dispatchEvent(new CustomEvent('laclave_force_cloud_sync'));

  return { updatedStats, syncResult };
}
