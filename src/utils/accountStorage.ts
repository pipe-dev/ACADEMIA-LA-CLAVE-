// Claves de almacenamiento pertenecientes al progreso de un alumno específico
import { DAILY_QUESTS_STORAGE_KEY, LEGACY_DAILY_QUESTS_STORAGE_KEY } from './dailyQuestsEngine';
import { getLocalCalendarDate } from './streakPrompt';

export const SYNC_OWNER_STORAGE_KEY = 'laclave_sync_owner_user_id';
export const SYNC_RECORD_STORAGE_KEY = 'laclave_progress_sync_record_v1';

export const ACCOUNT_PROGRESS_STORAGE_KEYS = [
  'laclave_user_stats_v6',
  'laclave_units_v8',
  DAILY_QUESTS_STORAGE_KEY,
  LEGACY_DAILY_QUESTS_STORAGE_KEY,
  'laclave_vocal_range_saved',
  'laclave_vocal_range_classification',
  'laclave_voice_gender',
  'laclave_user_name',
  'laclave_user_avatar',
  'laclave_profile_configured',
  'laclave_progress_last_synced_hash',
  'laclave_progress_sync_pending',
  SYNC_RECORD_STORAGE_KEY,
  'laclave_offline_queue_v1',
  'laclave_streak_claimed_date',
  'laclave_last_streak_date',
  'laclave_streak_freezes',
  'laclave_streak_practice_v1',
  'laclave_seen_progress_news_v2',
  'laclave_tuner_progress_v2',
  'laclave_tuner_max_combo',
  'laclave_notes_tuned_total',
  'laclave_notes_listened_total',
  'laclave_breathing_completed_count',
  'laclave_stability_max_sec',
  'laclave_voice_eval_stars',
  'laclave_voice_eval_completed_count',
  'laclave_karaoke_completed_count',
  'laclave_rhythm_lessons_completed',
  'laclave_unit1_celebrated',
  'laclave_unit2_celebrated',
  'laclave_unit3_celebrated',
  'laclave_unit4_celebrated',
  'laclave_duel_history',
  'laclave_tuned_history',
  'laclave_unit4_flappy_record',
  'laclave_active_dates_log',
  'laclave_daily_practice_log_v1',
  'laclave_daily_xp_log_v1',
  'laclave_daily_xp_snapshots_v1',
  'laclave_vocal_range_history_v1',
  'laclave_last_vocal_range_check_date',
  'laclave_vocal_range_snoozed_until',
  'afinapp_karaoke_history',
] as const;

export function clearAccountProgressStorage(options?: { clearOwner?: boolean }): void {
  if (typeof window === 'undefined') return;
  try {
    for (const key of ACCOUNT_PROGRESS_STORAGE_KEYS) {
      localStorage.removeItem(key);
    }
    if (options?.clearOwner) {
      localStorage.removeItem(SYNC_OWNER_STORAGE_KEY);
    }
  } catch {}
}

export function clearSessionClientCache(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem('laclave_cached_session_user_v1');
    localStorage.removeItem('laclave_last_session_check_v1');
    localStorage.removeItem('laclave_last_server_time_v1');
  } catch {}
}

// ─── Progreso local que viaja con la cuenta dentro de progress_data ───
// Afinador, contadores de insignias y fecha de la última racha reclamada: sin esto se pierden
// al cerrar sesión o al entrar desde otro dispositivo.
const TUNER_PROGRESS_KEY = 'laclave_tuner_progress_v2';
const STREAK_CLAIMED_DATE_KEY = 'laclave_streak_claimed_date';
const LEGACY_STREAK_DATE_KEY = 'laclave_last_streak_date';
const SYNCED_COUNTER_KEYS = [
  'laclave_tuner_max_combo',
  'laclave_notes_tuned_total',
  'laclave_notes_listened_total',
  'laclave_breathing_completed_count',
  'laclave_stability_max_sec',
  'laclave_voice_eval_stars',
  'laclave_voice_eval_completed_count',
  'laclave_karaoke_completed_count',
  'laclave_rhythm_lessons_completed',
  'laclave_unit4_flappy_record',
] as const;
// Historiales por fecha { 'YYYY-MM-DD': número }
const SYNCED_DAY_LOG_KEYS = ['laclave_daily_practice_log_v1', 'laclave_daily_xp_log_v1'] as const;
const ACTIVE_DATES_KEY = 'laclave_active_dates_log';
const VOCAL_HISTORY_KEY = 'laclave_vocal_range_history_v1';
const MAX_SYNCED_DAYS = 60;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const LOCAL_PROGRESS_HYDRATED_EVENT = 'laclave_local_progress_hydrated';

type TunerStars = Record<string, Record<string, number>>;

function toNonNegativeNumber(raw: unknown): number | null {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? parseFloat(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function parseTunerStars(raw: unknown): TunerStars {
  let source: unknown = raw;
  if (typeof raw === 'string') {
    try {
      source = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  const result: TunerStars = {};
  if (!source || typeof source !== 'object' || Array.isArray(source)) return result;
  for (const [difficulty, levels] of Object.entries(source as Record<string, unknown>)) {
    if (!levels || typeof levels !== 'object' || Array.isArray(levels)) continue;
    const cleanLevels: Record<string, number> = {};
    for (const [level, stars] of Object.entries(levels as Record<string, unknown>)) {
      const value = toNonNegativeNumber(stars);
      if (value !== null) cleanLevels[level] = value;
    }
    result[difficulty] = cleanLevels;
  }
  return result;
}

function parseJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseDayLog(raw: unknown): Record<string, number> {
  const source = parseJson(raw);
  const result: Record<string, number> = {};
  if (!source || typeof source !== 'object' || Array.isArray(source)) return result;
  for (const [day, value] of Object.entries(source as Record<string, unknown>)) {
    const n = toNonNegativeNumber(value);
    if (DATE_PATTERN.test(day) && n !== null) result[day] = n;
  }
  return result;
}

function parseActiveDates(raw: unknown): string[] {
  const source = parseJson(raw);
  if (!Array.isArray(source)) return [];
  return [...new Set(source.filter((d): d is string => typeof d === 'string' && DATE_PATTERN.test(d)))].sort();
}

type VocalHistoryItem = { id: string; date: string } & Record<string, unknown>;

function parseVocalHistory(raw: unknown): VocalHistoryItem[] {
  const source = parseJson(raw);
  if (!Array.isArray(source)) return [];
  return source.filter(
    (e): e is VocalHistoryItem =>
      Boolean(e) && typeof e.id === 'string' && typeof e.date === 'string' &&
      Number.isFinite(e.minPitch) && Number.isFinite(e.maxPitch)
  );
}

export function collectSyncedLocalProgress(): Record<string, string> {
  const snapshot: Record<string, string> = {};
  if (typeof window === 'undefined') return snapshot;
  try {
    const tuner = localStorage.getItem(TUNER_PROGRESS_KEY);
    if (tuner) snapshot[TUNER_PROGRESS_KEY] = tuner;
    for (const key of SYNCED_COUNTER_KEYS) {
      const value = localStorage.getItem(key);
      if (value !== null) snapshot[key] = value;
    }
    for (const key of SYNCED_DAY_LOG_KEYS) {
      const recent = Object.entries(parseDayLog(localStorage.getItem(key))).sort().slice(-MAX_SYNCED_DAYS);
      if (recent.length > 0) snapshot[key] = JSON.stringify(Object.fromEntries(recent));
    }
    const activeDates = parseActiveDates(localStorage.getItem(ACTIVE_DATES_KEY)).slice(-MAX_SYNCED_DAYS);
    if (activeDates.length > 0) snapshot[ACTIVE_DATES_KEY] = JSON.stringify(activeDates);
    const vocalHistory = parseVocalHistory(localStorage.getItem(VOCAL_HISTORY_KEY)).slice(-MAX_SYNCED_DAYS);
    if (vocalHistory.length > 0) snapshot[VOCAL_HISTORY_KEY] = JSON.stringify(vocalHistory);
    const claimed = localStorage.getItem(STREAK_CLAIMED_DATE_KEY) || localStorage.getItem(LEGACY_STREAK_DATE_KEY);
    if (claimed) snapshot[STREAK_CLAIMED_DATE_KEY] = claimed;
  } catch {}
  return snapshot;
}

/**
 * Fusiona el progreso local guardado en la nube sin retroceder nunca: mejores estrellas por nivel,
 * máximo de cada contador y la fecha de racha más reciente. Devuelve true si cambió localStorage.
 * La fecha de racha va pareada con la racha: solo se restaura cuando también se adopta la racha de la nube.
 */
export function mergeSyncedLocalProgress(
  remote: unknown,
  options: { includeStreakDate?: boolean } = {}
): boolean {
  const includeStreakDate = options.includeStreakDate !== false;
  if (typeof window === 'undefined' || !remote || typeof remote !== 'object' || Array.isArray(remote)) return false;
  const cloud = remote as Record<string, unknown>;
  let changed = false;
  try {
    if (cloud[TUNER_PROGRESS_KEY] !== undefined) {
      const cloudStars = parseTunerStars(cloud[TUNER_PROGRESS_KEY]);
      const merged = parseTunerStars(localStorage.getItem(TUNER_PROGRESS_KEY));
      let tunerChanged = false;
      for (const [difficulty, levels] of Object.entries(cloudStars)) {
        for (const [level, stars] of Object.entries(levels)) {
          const current = merged[difficulty]?.[level];
          if (stars > 0 && (current === undefined || stars > current)) {
            merged[difficulty] = { ...(merged[difficulty] || {}), [level]: stars };
            tunerChanged = true;
          }
        }
      }
      if (tunerChanged) {
        localStorage.setItem(TUNER_PROGRESS_KEY, JSON.stringify(merged));
        changed = true;
      }
    }

    for (const key of SYNCED_COUNTER_KEYS) {
      const cloudValue = toNonNegativeNumber(cloud[key]);
      if (cloudValue === null) continue;
      const localValue = toNonNegativeNumber(localStorage.getItem(key)) ?? 0;
      if (cloudValue > localValue) {
        localStorage.setItem(key, String(cloudValue));
        changed = true;
      }
    }

    for (const key of SYNCED_DAY_LOG_KEYS) {
      const local = parseDayLog(localStorage.getItem(key));
      let logChanged = false;
      for (const [day, value] of Object.entries(parseDayLog(cloud[key]))) {
        if (value > (local[day] ?? 0)) {
          local[day] = value;
          logChanged = true;
        }
      }
      if (logChanged) {
        localStorage.setItem(key, JSON.stringify(local));
        changed = true;
      }
    }

    const localDates = parseActiveDates(localStorage.getItem(ACTIVE_DATES_KEY));
    const allDates = parseActiveDates([...localDates, ...parseActiveDates(cloud[ACTIVE_DATES_KEY])]);
    if (allDates.length > localDates.length) {
      localStorage.setItem(ACTIVE_DATES_KEY, JSON.stringify(allDates));
      changed = true;
    }

    const localHistory = parseVocalHistory(localStorage.getItem(VOCAL_HISTORY_KEY));
    const localIds = new Set(localHistory.map((e) => e.id));
    const missing = parseVocalHistory(cloud[VOCAL_HISTORY_KEY]).filter((e) => !localIds.has(e.id));
    if (missing.length > 0) {
      const allHistory = [...missing, ...localHistory].sort((a, b) => a.date.localeCompare(b.date));
      localStorage.setItem(VOCAL_HISTORY_KEY, JSON.stringify(allHistory));
      changed = true;
    }

    const cloudClaimed = cloud[STREAK_CLAIMED_DATE_KEY];
    if (
      includeStreakDate &&
      typeof cloudClaimed === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(cloudClaimed) &&
      cloudClaimed <= getLocalCalendarDate()
    ) {
      const localClaimed =
        localStorage.getItem(STREAK_CLAIMED_DATE_KEY) || localStorage.getItem(LEGACY_STREAK_DATE_KEY) || '';
      if (cloudClaimed > localClaimed) {
        localStorage.setItem(STREAK_CLAIMED_DATE_KEY, cloudClaimed);
        localStorage.setItem(LEGACY_STREAK_DATE_KEY, cloudClaimed);
        changed = true;
      }
    }
  } catch {}
  return changed;
}

// ─── Envío del progreso pendiente antes de cerrar sesión ───
/** Devuelve true solo si la nube confirmó que tiene todo lo de este dispositivo */
type ProgressFlusher = () => Promise<boolean | void>;
let progressFlusher: ProgressFlusher | null = null;
let accountSyncBlocked = false;

export function registerProgressFlusher(flusher: ProgressFlusher): () => void {
  progressFlusher = flusher;
  return () => {
    if (progressFlusher === flusher) progressFlusher = null;
  };
}

/**
 * Envía a la nube lo pendiente (con tope de espera) y bloquea las sincronizaciones posteriores de esta página.
 * Devuelve true si la nube confirmó todo; con false no se debe borrar el progreso local.
 */
export async function flushProgressBeforeLogout(timeoutMs = 4000): Promise<boolean> {
  let confirmed = false;
  if (progressFlusher) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        progressFlusher(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
        }),
      ]);
      confirmed = result === true;
    } catch {
      // El cierre de sesión continúa aunque la nube no responda
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  accountSyncBlocked = true;
  return confirmed;
}

/** El cierre de sesión no se completó: la página sigue abierta y debe volver a sincronizar. */
export function resumeAccountSync(): void {
  accountSyncBlocked = false;
}

export function isAccountSyncBlocked(): boolean {
  return accountSyncBlocked;
}
