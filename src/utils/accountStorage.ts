// Claves de almacenamiento pertenecientes al progreso de un alumno específico
import { DAILY_QUESTS_STORAGE_KEY, LEGACY_DAILY_QUESTS_STORAGE_KEY } from './dailyQuestsEngine';

export const SYNC_OWNER_STORAGE_KEY = 'laclave_sync_owner_user_id';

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
  'laclave_offline_queue_v1',
  'laclave_streak_claimed_date',
  'laclave_last_streak_date',
  'laclave_streak_freezes',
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
