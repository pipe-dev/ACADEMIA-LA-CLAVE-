import { useEffect, useRef, useCallback } from 'react';
import { UserStats } from '../../types';
import { mutationQueue } from '@/lib/mutationQueue';
import { DAILY_QUESTS_STORAGE_KEY, LEGACY_DAILY_QUESTS_STORAGE_KEY } from '@/utils/dailyQuestsEngine';
import {
  SYNC_OWNER_STORAGE_KEY,
  LOCAL_PROGRESS_HYDRATED_EVENT,
  clearAccountProgressStorage,
  collectSyncedLocalProgress,
  mergeSyncedLocalProgress,
  registerProgressFlusher,
  isAccountSyncBlocked,
} from '@/utils/accountStorage';
import { setStoredStreakFreezes } from '@/utils/streakPrompt';

interface UseCloudProgressSyncParams {
  userStats: UserStats;
  setUserStats: React.Dispatch<React.SetStateAction<UserStats>>;
  isOnline: boolean;
  sessionUser: { id: string; name: string } | null;
  onHydrateUnits: (rawJson: string | null) => void;
  onHydrateDailyQuests: (rawJson: string | null) => void;
  onResetLocalState: (fallbackName?: string) => void;
}

const STORAGE_KEY_PENDING = 'laclave_progress_sync_pending';
const STORAGE_KEY_LAST_HASH = 'laclave_progress_last_synced_hash';

function computePayloadHash(payload: unknown): string {
  try {
    const str = JSON.stringify(payload);
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = (hash << 5) - hash + str.charCodeAt(i);
      hash |= 0;
    }
    return String(hash);
  } catch {
    return String(Date.now());
  }
}

export function useCloudProgressSync({
  userStats,
  setUserStats,
  isOnline,
  sessionUser,
  onHydrateUnits,
  onHydrateDailyQuests,
  onResetLocalState,
}: UseCloudProgressSyncParams) {
  const initialSyncDone = useRef(false);
  const lastSyncedUserIdRef = useRef<string | null>(null);
  const isSyncingRef = useRef(false);
  const lastSyncedHash = useRef<string>(
    typeof window !== 'undefined' ? (localStorage.getItem(STORAGE_KEY_LAST_HASH) || '') : ''
  );

  const sessionUserId = sessionUser?.id || null;
  const sessionUserName = sessionUser?.name || undefined;

  const getFullProgressPayload = useCallback(() => {
    const questsRaw =
      typeof window !== 'undefined'
        ? (localStorage.getItem(DAILY_QUESTS_STORAGE_KEY) ?? localStorage.getItem(LEGACY_DAILY_QUESTS_STORAGE_KEY))
        : null;

    return {
      userStats,
      unitsProgress: typeof window !== 'undefined' ? localStorage.getItem('laclave_units_v8') : null,
      dailyQuests: questsRaw,
      vocalRange: typeof window !== 'undefined' ? localStorage.getItem('laclave_vocal_range_saved') : null,
      vocalRangeClassification: typeof window !== 'undefined' ? localStorage.getItem('laclave_vocal_range_classification') : null,
      voiceGender: typeof window !== 'undefined' ? localStorage.getItem('laclave_voice_gender') : null,
      localProgress: collectSyncedLocalProgress(),
    };
  }, [userStats]);

  // Synchronize payload to Cloudflare D1
  const syncToCloud = useCallback(async (isExiting = false) => {
    if (typeof window === 'undefined' || !sessionUserId || !initialSyncDone.current || isAccountSyncBlocked()) return;
    if (!navigator.onLine && !isExiting) {
      localStorage.setItem(STORAGE_KEY_PENDING, 'true');
      return;
    }

    const payload = getFullProgressPayload();
    const currentHash = computePayloadHash(payload);

    // Dirty-state check: skip sync if nothing changed
    if (currentHash === lastSyncedHash.current && !localStorage.getItem(STORAGE_KEY_PENDING)) {
      return;
    }

    if (isSyncingRef.current && !isExiting) return;
    isSyncingRef.current = true;

    const bodyData = JSON.stringify({
      xp: userStats.xp || 0,
      level: userStats.level || 1,
      streak: userStats.streak || 0,
      progressData: JSON.stringify(payload),
    });

    try {
      if (isExiting) {
        const bodyBytes = typeof Blob !== 'undefined' ? new Blob([bodyData]).size : bodyData.length;
        localStorage.setItem(STORAGE_KEY_PENDING, 'true');
        // El límite real de keepalive en navegadores ronda ~64 KB; no marcar completado si excede o antes de confirmar respuesta
        if (bodyBytes <= 60000) {
          fetch('/api/user/progress', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: bodyData,
            keepalive: true,
          })
            .then((res) => {
              if (res.ok) {
                lastSyncedHash.current = currentHash;
                localStorage.setItem(STORAGE_KEY_LAST_HASH, currentHash);
                localStorage.removeItem(STORAGE_KEY_PENDING);
              }
            })
            .catch(() => {});
        }
        return;
      }

      await mutationQueue.enqueue(async () => {
        const res = await fetch('/api/user/progress', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: bodyData,
        });

        if (res.ok) {
          lastSyncedHash.current = currentHash;
          localStorage.setItem(STORAGE_KEY_LAST_HASH, currentHash);
          localStorage.removeItem(STORAGE_KEY_PENDING);
        } else {
          localStorage.setItem(STORAGE_KEY_PENDING, 'true');
        }
      });
    } catch {
      localStorage.setItem(STORAGE_KEY_PENDING, 'true');
    } finally {
      isSyncingRef.current = false;
    }
  }, [getFullProgressPayload, sessionUserId, userStats.xp, userStats.level, userStats.streak]);

  // 1. Initial sync on app load / account switch: pull full cloud progress
  useEffect(() => {
    if (!sessionUserId) return;

    if (lastSyncedUserIdRef.current !== sessionUserId) {
      initialSyncDone.current = false;
      lastSyncedUserIdRef.current = sessionUserId;
    }

    if (!isOnline || initialSyncDone.current) return;

    let isMounted = true;
    async function loadCloudProgress() {
      try {
        const previousOwner = localStorage.getItem(SYNC_OWNER_STORAGE_KEY);
        const switchedAccount = Boolean(previousOwner && previousOwner !== sessionUserId);

        if (switchedAccount) {
          clearAccountProgressStorage();
          lastSyncedHash.current = '';
        }

        const res = await fetch('/api/user/progress', { method: 'GET', cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();

        if (!isMounted) return;

        if (data.success && data.progress && data.progress.progress_data) {
          const parsed = JSON.parse(data.progress.progress_data);
          const cloudStats = parsed.userStats || parsed;
          const hasPendingLocalSync =
            !switchedAccount &&
            typeof window !== 'undefined' &&
            localStorage.getItem(STORAGE_KEY_PENDING) === 'true';
          // Un xp no numérico en la nube (p. ej. NaN guardado como null) cuenta como 0 y no bloquea la hidratación
          const cloudXp =
            cloudStats && typeof cloudStats.xp === 'number' && Number.isFinite(cloudStats.xp) ? cloudStats.xp : 0;
          const shouldHydrate =
            switchedAccount ||
            (!hasPendingLocalSync &&
              Boolean(cloudStats) &&
              cloudXp >= (userStats.xp || 0));

          // Restaurar el progreso que vive fuera de userStats (afinador y contadores de insignias, que solo crecen).
          // La fecha de racha solo acompaña a la racha de la nube cuando esta se adopta, para no desparejarlas.
          const restoredLocalProgress = mergeSyncedLocalProgress(parsed.localProgress, {
            includeStreakDate: Boolean(shouldHydrate && cloudStats),
          });

          if (shouldHydrate && cloudStats) {
            if (typeof cloudStats.streakFreezes === 'number') {
              setStoredStreakFreezes(cloudStats.streakFreezes);
            }

            setUserStats((prev) => {
              const localName = !switchedAccount
                ? ((typeof window !== 'undefined' ? localStorage.getItem('laclave_user_name') : null) || prev.name)
                : null;
              const localAvatar = !switchedAccount
                ? ((typeof window !== 'undefined' ? localStorage.getItem('laclave_user_avatar') : null) || prev.avatarUrl)
                : null;
              const localRange = !switchedAccount
                ? ((typeof window !== 'undefined' ? localStorage.getItem('laclave_vocal_range_classification') : null) || prev.vocalRange)
                : null;

              const chosenName =
                localName && localName !== 'Alex' && localName.trim()
                  ? localName.trim()
                  : cloudStats.name || sessionUserName || prev.name;
              const chosenAvatar =
                localAvatar && !localAvatar.includes('avatar-soprano.svg')
                  ? localAvatar
                  : cloudStats.avatarUrl || prev.avatarUrl;
              const chosenRange = localRange || cloudStats.vocalRange || prev.vocalRange;

              return {
                ...prev,
                ...cloudStats,
                name: chosenName,
                avatarUrl: chosenAvatar,
                vocalRange: chosenRange,
                xp: cloudXp,
                // Sin heredar lo gastado por otra cuenta ni por un saldo local que se acaba de descartar
                xpSpent: typeof cloudStats.xpSpent === 'number' ? cloudStats.xpSpent : 0,
                level: cloudStats.level || 1,
                streak: cloudStats.streak || 0,
              };
            });

            if (parsed.unitsProgress) {
              onHydrateUnits(parsed.unitsProgress);
            } else if (switchedAccount) {
              onHydrateUnits(null);
            }

            const cloudQuests =
              typeof parsed.dailyQuests === 'string'
                ? parsed.dailyQuests
                : parsed.dailyQuests
                  ? JSON.stringify(parsed.dailyQuests)
                  : null;
            if (cloudQuests) {
              onHydrateDailyQuests(cloudQuests);
            } else if (switchedAccount) {
              onHydrateDailyQuests(null);
            }

            if (parsed.vocalRange) localStorage.setItem('laclave_vocal_range_saved', parsed.vocalRange);
            if (parsed.vocalRangeClassification) {
              localStorage.setItem('laclave_vocal_range_classification', parsed.vocalRangeClassification);
            }
            if (parsed.voiceGender) localStorage.setItem('laclave_voice_gender', parsed.voiceGender);
          }

          if (restoredLocalProgress) {
            window.dispatchEvent(new Event(LOCAL_PROGRESS_HYDRATED_EVENT));
          }
        } else if (switchedAccount) {
          onResetLocalState(sessionUserName);
        }

        if (sessionUserId) {
          localStorage.setItem(SYNC_OWNER_STORAGE_KEY, sessionUserId);
        }
        initialSyncDone.current = true;

        // If there were pending offline edits for the same account, sync them now
        if (!switchedAccount && localStorage.getItem(STORAGE_KEY_PENDING) === 'true') {
          syncToCloud(false);
        }
      } catch {
        // Offline resilience
      }
    }

    loadCloudProgress();

    return () => {
      isMounted = false;
    };
  }, [
    isOnline,
    onHydrateDailyQuests,
    onHydrateUnits,
    onResetLocalState,
    sessionUserId,
    sessionUserName,
    setUserStats,
    syncToCloud,
    userStats.xp,
  ]);

  // 2. Guard 1: Debounced save when userStats change
  useEffect(() => {
    if (!initialSyncDone.current) return;

    try {
      localStorage.setItem(STORAGE_KEY_PENDING, 'true');
    } catch {}

    if (!isOnline) return;

    const timeout = setTimeout(() => {
      syncToCloud(false);
    }, 5000);

    return () => clearTimeout(timeout);
  }, [userStats, isOnline, syncToCloud]);

  // Cierre de sesión: esperar el envío en curso y mandar el estado más reciente antes de borrar lo local
  useEffect(() => {
    return registerProgressFlusher(async () => {
      await mutationQueue.enqueue(async () => {});
      await syncToCloud(false);
    });
  }, [syncToCloud]);

  // Immediate force sync on explicit user profile/settings save
  useEffect(() => {
    const handleForceSync = () => {
      syncToCloud(false);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('laclave_force_cloud_sync', handleForceSync);
      return () => window.removeEventListener('laclave_force_cloud_sync', handleForceSync);
    }
  }, [syncToCloud]);

  // 3. Guard 2 & 3: Heartbeat + Visibility/Pagehide exit detection
  useEffect(() => {
    // Guard 2: 5-minute heartbeat check for active long sessions
    const heartbeat = setInterval(() => {
      if (document.visibilityState === 'visible') {
        syncToCloud(false);
      }
    }, 5 * 60 * 1000);

    // Guard 3: Flush on background or tab close
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        syncToCloud(true);
      } else if (document.visibilityState === 'visible') {
        if (localStorage.getItem(STORAGE_KEY_PENDING) === 'true') {
          syncToCloud(false);
        }
      }
    };

    const handlePageHide = () => {
      syncToCloud(true);
    };

    const handleOnline = () => {
      if (localStorage.getItem(STORAGE_KEY_PENDING) === 'true') {
        syncToCloud(false);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('online', handleOnline);

    return () => {
      clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('online', handleOnline);
    };
  }, [syncToCloud]);
}
