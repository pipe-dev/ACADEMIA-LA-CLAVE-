import { useEffect, useRef, useCallback, useState } from 'react';
import { UserStats } from '../../types';
import { mutationQueue } from '@/lib/mutationQueue';
import { DAILY_QUESTS_STORAGE_KEY, LEGACY_DAILY_QUESTS_STORAGE_KEY } from '@/utils/dailyQuestsEngine';
import {
  SYNC_OWNER_STORAGE_KEY,
  SYNC_RECORD_STORAGE_KEY,
  LOCAL_PROGRESS_HYDRATED_EVENT,
  clearAccountProgressStorage,
  collectSyncedLocalProgress,
  mergeSyncedLocalProgress,
  registerProgressFlusher,
  isAccountSyncBlocked,
} from '@/utils/accountStorage';
import { LEGACY_STREAK_KEY, STREAK_CLAIMED_KEY, setStoredStreakFreezes } from '@/utils/streakPrompt';
import { evaluateBadges } from '@/utils/badgeHelper';
import { INITIAL_USER_STATS } from '@/data/academyData';
import {
  ProgressSnapshot,
  SyncRecord,
  chooseFallbackBase,
  isSameProgress,
  mergeQuestsRaw,
  mergeStreak,
  mergeUnitsRaw,
  mergeUserStats,
  mergeVocalRange,
  parseCloudProgress,
  resolveSyncBase,
  toSnapshotStats,
  withSyncMark,
} from '@/utils/progressMerge';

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
const STORAGE_KEY_STATS = 'laclave_user_stats_v6';
const STORAGE_KEY_UNITS = 'laclave_units_v8';
const STORAGE_KEY_RANGE = 'laclave_vocal_range_saved';
const STORAGE_KEY_RANGE_CLASS = 'laclave_vocal_range_classification';
const STORAGE_KEY_GENDER = 'laclave_voice_gender';
const REQUEST_TIMEOUT_MS = 20000;
const MIN_PULL_INTERVAL_MS = 30000;
const MAX_CONFLICT_RETRIES = 3;
const MAX_INFLIGHT = 12;

interface CloudProgressRow {
  progress_data: string;
  updated_at: string;
}

function createSyncId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function loadSyncRecord(): SyncRecord | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(SYNC_RECORD_STORAGE_KEY) || 'null');
    return parsed && parsed.base && Array.isArray(parsed.inflight) ? parsed : null;
  } catch {
    return null;
  }
}

function readQuestsRaw(): string | null {
  return localStorage.getItem(DAILY_QUESTS_STORAGE_KEY) ?? localStorage.getItem(LEGACY_DAILY_QUESTS_STORAGE_KEY);
}

function takeSnapshot(stats: UserStats): ProgressSnapshot {
  return {
    stats: toSnapshotStats(stats),
    streakDate: localStorage.getItem(STREAK_CLAIMED_KEY) || localStorage.getItem(LEGACY_STREAK_KEY),
    vocalRange: localStorage.getItem(STORAGE_KEY_RANGE),
    vocalRangeClassification: localStorage.getItem(STORAGE_KEY_RANGE_CLASS),
    voiceGender: localStorage.getItem(STORAGE_KEY_GENDER),
  };
}

function buildPayload(stats: UserStats) {
  return {
    userStats: stats,
    unitsProgress: localStorage.getItem(STORAGE_KEY_UNITS),
    dailyQuests: readQuestsRaw(),
    vocalRange: localStorage.getItem(STORAGE_KEY_RANGE),
    vocalRangeClassification: localStorage.getItem(STORAGE_KEY_RANGE_CLASS),
    voiceGender: localStorage.getItem(STORAGE_KEY_GENDER),
    localProgress: collectSyncedLocalProgress(),
  };
}

async function requestProgress(init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch('/api/user/progress', { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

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
  const lastPullAtRef = useRef(0);
  const lastSyncedHash = useRef<string>(
    typeof window !== 'undefined' ? (localStorage.getItem(STORAGE_KEY_LAST_HASH) || '') : ''
  );
  // Cada página escribe con su propio linaje: dos pestañas parten de estados distintos
  const [lineage] = useState(createSyncId);
  const [initialRecord] = useState<SyncRecord | null>(() => (typeof window !== 'undefined' ? loadSyncRecord() : null));
  const recordRef = useRef<SyncRecord | null>(initialRecord);

  const sessionUserId = sessionUser?.id || null;
  const sessionUserName = sessionUser?.name || undefined;

  const statsRef = useRef(userStats);
  const handlersRef = useRef({ onHydrateUnits, onHydrateDailyQuests, onResetLocalState });
  const sessionRef = useRef<{ id: string | null; name?: string }>({ id: sessionUserId, name: sessionUserName });

  useEffect(() => {
    handlersRef.current = { onHydrateUnits, onHydrateDailyQuests, onResetLocalState };
    sessionRef.current = { id: sessionUserId, name: sessionUserName };
  }, [onHydrateUnits, onHydrateDailyQuests, onResetLocalState, sessionUserId, sessionUserName]);

  // Las estadísticas guardadas y su base se escriben siempre juntas: por separado, el avance se contaría mal
  const persistRecord = useCallback(() => {
    if (!recordRef.current || isAccountSyncBlocked()) return;
    try {
      localStorage.setItem(STORAGE_KEY_STATS, JSON.stringify(statsRef.current));
      localStorage.setItem(SYNC_RECORD_STORAGE_KEY, JSON.stringify(recordRef.current));
    } catch {}
  }, []);

  useEffect(() => {
    statsRef.current = userStats;
    if (initialSyncDone.current) persistRecord();
  }, [userStats, persistRecord]);

  /** Combina la fila de la nube con lo local y la toma como nueva base. */
  const reconcile = useCallback((row: CloudProgressRow | null) => {
    const owner = sessionRef.current.id;
    if (!owner) return;
    if (!row?.progress_data) {
      recordRef.current = {
        owner,
        lineage,
        base: { version: row?.updated_at ?? null, marks: {}, snapshot: null },
        inflight: [],
      };
      persistRecord();
      return;
    }

    const { parsed, snapshot: cloud, marks } = parseCloudProgress(row.progress_data);
    const local = takeSnapshot(statsRef.current);
    const knownBase = resolveSyncBase(recordRef.current, marks);
    const base =
      knownBase ?? chooseFallbackBase(local, cloud, localStorage.getItem(STORAGE_KEY_PENDING) === 'true');

    let restoredLocalProgress = mergeSyncedLocalProgress(parsed.localProgress, { includeStreakDate: false });
    try {
      const { streakDate } = mergeStreak(local, base, cloud);
      if (streakDate && streakDate !== local.streakDate) {
        localStorage.setItem(STREAK_CLAIMED_KEY, streakDate);
        localStorage.setItem(LEGACY_STREAK_KEY, streakDate);
        restoredLocalProgress = true;
      }
      const range = mergeVocalRange(local, base, cloud);
      if (range.vocalRange) localStorage.setItem(STORAGE_KEY_RANGE, range.vocalRange);
      if (range.vocalRangeClassification) localStorage.setItem(STORAGE_KEY_RANGE_CLASS, range.vocalRangeClassification);
      if (range.voiceGender) localStorage.setItem(STORAGE_KEY_GENDER, range.voiceGender);
    } catch {}

    const unitsRaw = localStorage.getItem(STORAGE_KEY_UNITS);
    const mergedUnits = mergeUnitsRaw(unitsRaw, parsed.unitsProgress);
    if (mergedUnits && mergedUnits !== unitsRaw) handlersRef.current.onHydrateUnits(mergedUnits);

    const questsRaw = readQuestsRaw();
    const mergedQuests = mergeQuestsRaw(questsRaw, parsed.dailyQuests);
    if (mergedQuests && mergedQuests !== questsRaw) handlersRef.current.onHydrateDailyQuests(mergedQuests);

    const applyMerge = (prev: UserStats): UserStats => {
      const merged = mergeUserStats(prev, local, base, cloud);
      // Sin base no se sabe quién cambió el perfil: un valor propio nunca cede ante el de fábrica
      if (!knownBase) {
        if (merged.name === INITIAL_USER_STATS.name) {
          merged.name = prev.name !== INITIAL_USER_STATS.name ? prev.name : sessionRef.current.name || prev.name;
        }
        if (merged.avatarUrl === INITIAL_USER_STATS.avatarUrl) merged.avatarUrl = prev.avatarUrl;
      }
      return { ...merged, badges: evaluateBadges(merged) };
    };
    const nextStats = applyMerge(statsRef.current);
    statsRef.current = nextStats;
    setUserStats(applyMerge);
    setStoredStreakFreezes(nextStats.streakFreezes ?? 0);
    try {
      if (localStorage.getItem('laclave_user_name')) localStorage.setItem('laclave_user_name', nextStats.name);
      if (localStorage.getItem('laclave_user_avatar')) localStorage.setItem('laclave_user_avatar', nextStats.avatarUrl);
    } catch {}

    recordRef.current = {
      owner,
      lineage,
      base: { version: row.updated_at, markId: marks[lineage], marks, snapshot: { ...cloud, stats: toSnapshotStats(cloud.stats) } },
      inflight: [],
    };
    // Si lo local no aporta nada nuevo no se reenvía: evita que dos dispositivos abiertos se reescriban sin fin
    const mergedPayload = buildPayload(nextStats);
    lastSyncedHash.current = isSameProgress(mergedPayload, parsed) ? computePayloadHash(mergedPayload) : '';
    persistRecord();
    if (restoredLocalProgress) window.dispatchEvent(new Event(LOCAL_PROGRESS_HYDRATED_EVENT));
  }, [lineage, persistRecord, setUserStats]);

  /** Trae la nube si cambió. La primera vez también resuelve el cambio de cuenta. */
  const pullFromCloud = useCallback(async () => {
    const userId = sessionRef.current.id;
    if (typeof window === 'undefined' || !userId || isAccountSyncBlocked() || !navigator.onLine) return;
    const baseAtStart = recordRef.current?.base;
    try {
      const res = await requestProgress({ method: 'GET', cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (!data.success || isAccountSyncBlocked() || sessionRef.current.id !== userId) return;
      lastPullAtRef.current = Date.now();
      const row: CloudProgressRow | null = data.progress || null;

      if (initialSyncDone.current) {
        // Un envío confirmado mientras tanto deja esta lectura obsoleta
        if (recordRef.current?.base !== baseAtStart) return;
        if ((row?.updated_at ?? null) === (baseAtStart?.version ?? null)) return;
        reconcile(row);
        return;
      }

      const previousOwner = localStorage.getItem(SYNC_OWNER_STORAGE_KEY);
      if (previousOwner && previousOwner !== userId) {
        clearAccountProgressStorage();
        recordRef.current = null;
        statsRef.current = { ...INITIAL_USER_STATS, name: sessionRef.current.name || INITIAL_USER_STATS.name };
        handlersRef.current.onResetLocalState(sessionRef.current.name);
      } else if (recordRef.current && recordRef.current.owner !== userId) {
        recordRef.current = null;
      }
      reconcile(row);
      localStorage.setItem(SYNC_OWNER_STORAGE_KEY, userId);
      initialSyncDone.current = true;
    } catch {
      // Sin conexión: se reintenta al volver la red, al volver a la app o con el siguiente cambio
    }
  }, [reconcile]);

  /** Envía lo local. Devuelve true si hubo conflicto y, ya combinado, hay que reenviar. */
  const pushToCloud = useCallback(async (isExiting = false): Promise<boolean> => {
    const record = recordRef.current;
    if (typeof window === 'undefined' || !sessionRef.current.id || !initialSyncDone.current || !record || isAccountSyncBlocked()) return false;
    if (!navigator.onLine && !isExiting) {
      localStorage.setItem(STORAGE_KEY_PENDING, 'true');
      return false;
    }

    const stats = statsRef.current;
    const snapshot = takeSnapshot(stats);
    const payload = buildPayload(stats);
    const currentHash = computePayloadHash(payload);
    if (currentHash === lastSyncedHash.current) {
      localStorage.removeItem(STORAGE_KEY_PENDING);
      return false;
    }
    localStorage.setItem(STORAGE_KEY_PENDING, 'true');

    const id = createSyncId();
    const marks = withSyncMark(record.base.marks, lineage, id);
    const body = JSON.stringify({
      xp: stats.xp || 0,
      level: stats.level || 1,
      streak: stats.streak || 0,
      baseVersion: record.base.version,
      progressData: JSON.stringify({ ...payload, syncMarks: marks }),
    });
    // El límite real de keepalive en navegadores ronda ~64 KB; lo pendiente se sube al volver
    if (isExiting && new Blob([body]).size > 60000) return false;

    const base = record.base;
    record.inflight = [...record.inflight, { id, marks, snapshot }].slice(-MAX_INFLIGHT);
    persistRecord();
    const forgetWrite = () => {
      record.inflight = record.inflight.filter((write) => write.id !== id);
      persistRecord();
    };

    try {
      const init: RequestInit = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body };
      const res = isExiting
        ? await fetch('/api/user/progress', { ...init, keepalive: true })
        : await requestProgress(init);

      if (res.ok) {
        const data = await res.json();
        // Otra respuesta ya movió la base: esta confirmación está incluida en ella
        if (recordRef.current !== record || record.base !== base) return false;
        record.base = { version: data.progress.updated_at, markId: id, marks, snapshot };
        record.inflight = [];
        lastSyncedHash.current = currentHash;
        persistRecord();
        if (isAccountSyncBlocked()) return false;
        localStorage.setItem(STORAGE_KEY_LAST_HASH, currentHash);
        localStorage.removeItem(STORAGE_KEY_PENDING);
      } else if (res.status === 409) {
        const data = await res.json();
        if (recordRef.current !== record || record.base !== base || isAccountSyncBlocked()) return false;
        forgetWrite();
        reconcile(data.progress || null);
        return true;
      } else if (res.status < 500) {
        forgetWrite();
      }
    } catch {
      // Respuesta desconocida: queda en inflight y la siguiente lectura dirá si llegó
    }
    return false;
  }, [lineage, persistRecord, reconcile]);

  // Lecturas y envíos van en fila; solo el envío de salida no espera
  const syncNow = useCallback(
    (pull: boolean) =>
      mutationQueue.enqueue(async () => {
        if (pull || !initialSyncDone.current) await pullFromCloud();
        for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt++) {
          if (!(await pushToCloud(false))) break;
        }
      }),
    [pullFromCloud, pushToCloud]
  );

  // 1. Carga inicial, cambio de cuenta y vuelta de la conexión
  useEffect(() => {
    if (!sessionUserId) return;
    if (lastSyncedUserIdRef.current !== sessionUserId) {
      initialSyncDone.current = false;
      lastSyncedUserIdRef.current = sessionUserId;
    }
    if (isOnline) void syncNow(true);
  }, [isOnline, sessionUserId, syncNow]);

  // 2. Guardado diferido cuando cambian las estadísticas
  useEffect(() => {
    if (!sessionUserId) return;
    if (initialSyncDone.current) {
      try {
        localStorage.setItem(STORAGE_KEY_PENDING, 'true');
      } catch {}
    }
    if (!isOnline) return;
    const timeout = setTimeout(() => void syncNow(false), 5000);
    return () => clearTimeout(timeout);
  }, [userStats, isOnline, sessionUserId, syncNow]);

  // Cierre de sesión: esperar el envío en curso y mandar el estado más reciente antes de borrar lo local
  useEffect(
    () =>
      registerProgressFlusher(async () => {
        await syncNow(false);
        return initialSyncDone.current && localStorage.getItem(STORAGE_KEY_PENDING) === null;
      }),
    [syncNow]
  );

  // Envío inmediato al guardar perfil o ajustes
  useEffect(() => {
    const handleForceSync = () => void syncNow(false);
    window.addEventListener('laclave_force_cloud_sync', handleForceSync);
    return () => window.removeEventListener('laclave_force_cloud_sync', handleForceSync);
  }, [syncNow]);

  // 3. Revisión periódica, salida y regreso a la app
  useEffect(() => {
    const heartbeat = setInterval(() => {
      if (document.visibilityState === 'visible') void syncNow(true);
    }, 5 * 60 * 1000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void pushToCloud(true);
      } else {
        // Pudo haber avances en otro dispositivo mientras esta pantalla estaba oculta
        void syncNow(Date.now() - lastPullAtRef.current > MIN_PULL_INTERVAL_MS);
      }
    };
    const handlePageHide = () => void pushToCloud(true);

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [pushToCloud, syncNow]);
}
