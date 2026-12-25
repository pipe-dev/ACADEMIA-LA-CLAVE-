// Fusión del progreso entre dispositivos a tres bandas: lo local, lo último confirmado (base) y la nube.
// A la nube se le suma solo lo que este dispositivo hizo desde la base, así un avance, una compra
// o un ajuste del panel hechos en otro sitio nunca se pisan.
import type { UserStats } from '../types';
import { calculateLevelFromXP, getLifetimeXp } from './levelHelper';
import { MAX_LIVES } from './livesEngine';
import { MAX_STREAK_FREEZES } from './streakPrompt';

export interface ProgressSnapshot {
  stats: Partial<UserStats>;
  streakDate: string | null;
  vocalRange: string | null;
  vocalRangeClassification: string | null;
  voiceGender: string | null;
}

export interface SyncWrite {
  id: string;
  marks: Record<string, string>;
  snapshot: ProgressSnapshot;
}

export interface SyncBase {
  version: string | null;
  /** Última escritura de este linaje que contiene la base; undefined si aún no escribió */
  markId?: string;
  marks: Record<string, string>;
  snapshot: ProgressSnapshot | null;
}

export interface SyncRecord {
  owner: string;
  lineage: string;
  base: SyncBase;
  /** Envíos cuya respuesta no se conoce: pudieron llegar aunque la app se cerrara */
  inflight: SyncWrite[];
}

const MAX_SYNC_MARKS = 60;

const num = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const asText = (value: unknown): string | null =>
  typeof value === 'string' && value ? value : value && typeof value === 'object' ? JSON.stringify(value) : null;

/** Copia ligera de las estadísticas: sin lo que se recalcula (insignias) ni historiales largos */
export function toSnapshotStats(stats: Partial<UserStats>): Partial<UserStats> {
  const copy = { ...stats };
  delete copy.badges;
  delete copy.xpHistory;
  delete copy.recentLessons;
  return copy;
}

export function parseCloudProgress(rawProgressData: string): {
  parsed: Record<string, unknown>;
  snapshot: ProgressSnapshot;
  marks: Record<string, string>;
} {
  let parsed: Record<string, unknown> = {};
  try {
    const candidate = JSON.parse(rawProgressData);
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) parsed = candidate;
  } catch {}
  const rawStats = parsed.userStats ?? parsed;
  const stats = (rawStats && typeof rawStats === 'object' ? rawStats : {}) as Partial<UserStats>;
  const localProgress = (parsed.localProgress ?? {}) as Record<string, unknown>;
  const marks: Record<string, string> = {};
  if (parsed.syncMarks && typeof parsed.syncMarks === 'object') {
    for (const [lineage, id] of Object.entries(parsed.syncMarks)) {
      if (typeof id === 'string') marks[lineage] = id;
    }
  }
  return {
    parsed,
    marks,
    snapshot: {
      stats,
      streakDate: asText(localProgress.laclave_streak_claimed_date),
      vocalRange: asText(parsed.vocalRange),
      vocalRangeClassification: asText(parsed.vocalRangeClassification),
      voiceGender: asText(parsed.voiceGender),
    },
  };
}

/** Compara dos progresos sin depender del orden de las claves ni de lo que se recalcula */
export function isSameProgress(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const normalize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(normalize);
    if (!value || typeof value !== 'object') return value;
    const entries = Object.entries(value)
      .filter(([key, v]) => v !== undefined && key !== 'syncMarks' && key !== 'badges' && key !== 'xpHistory')
      .sort(([x], [y]) => (x < y ? -1 : 1));
    return Object.fromEntries(entries.map(([key, v]) => [key, normalize(v)]));
  };
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}

/** Añade la marca de esta escritura y descarta las más antiguas (los id empiezan por la hora) */
export function withSyncMark(marks: Record<string, string>, lineage: string, id: string): Record<string, string> {
  const entries = Object.entries({ ...marks, [lineage]: id });
  entries.sort((a, b) => b[1].localeCompare(a[1]));
  return Object.fromEntries(entries.slice(0, MAX_SYNC_MARKS));
}

/** Averigua qué estado nuestro contiene ya la nube. null si no se puede saber. */
export function resolveSyncBase(
  record: SyncRecord | null,
  cloudMarks: Record<string, string>
): ProgressSnapshot | null {
  if (!record) return null;
  const mark = cloudMarks[record.lineage];
  const landed = record.inflight.find((write) => write.id === mark);
  if (landed) return landed.snapshot;
  return mark === record.base.markId ? record.base.snapshot : null;
}

/**
 * Sin base fiable (primera vez o historial perdido) se conserva entero el lado con más XP ganado;
 * a igualdad gana lo local solo si tiene cambios sin subir.
 */
export function chooseFallbackBase(
  local: ProgressSnapshot,
  cloud: ProgressSnapshot,
  hasPendingLocal: boolean
): ProgressSnapshot {
  const localXp = getLifetimeXp(local.stats);
  const cloudXp = getLifetimeXp(cloud.stats);
  const localWins = localXp > cloudXp || (localXp === cloudXp && hasPendingLocal);
  return localWins ? cloud : local;
}

function previousDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

export function mergeStreak(
  local: ProgressSnapshot,
  base: ProgressSnapshot,
  cloud: ProgressSnapshot
): { streak: number; streakDate: string | null } {
  const localStreak = num(local.stats.streak);
  const baseStreak = num(base.stats.streak);
  const cloudStreak = num(cloud.stats.streak);
  const localDate = local.streakDate || '';
  const cloudDate = cloud.streakDate || '';

  if (localDate <= cloudDate) {
    const onlyLocalChanged = localDate === cloudDate && cloudStreak === baseStreak;
    return { streak: onlyLocalChanged ? localStreak : cloudStreak, streakDate: cloud.streakDate };
  }
  // Ajuste desde el panel: cambia la racha sin cambiar la fecha
  if (cloudStreak !== baseStreak && cloudDate === (base.streakDate || '')) {
    return { streak: cloudStreak + Math.max(0, localStreak - baseStreak), streakDate: local.streakDate };
  }
  // Ayer se reclamó en otro dispositivo y hoy en este: la racha continúa
  if (cloudDate && cloudDate === previousDay(localDate)) {
    return { streak: Math.max(localStreak, cloudStreak + 1), streakDate: local.streakDate };
  }
  return { streak: localStreak, streakDate: local.streakDate };
}

/** Valor nuevo de este dispositivo si lo cambió; si no, el de la nube */
function pick<T>(local: T, base: T | undefined, cloud: T | undefined | null): T {
  if (cloud === undefined || cloud === null) return local;
  return JSON.stringify(local) === JSON.stringify(base) ? cloud : local;
}

export function mergeUserStats(
  localStats: UserStats,
  local: ProgressSnapshot,
  base: ProgressSnapshot,
  cloud: ProgressSnapshot
): UserStats {
  const b = base.stats;
  const c = cloud.stats;
  const add = (key: 'lessonsCompleted' | 'practiceMinutes'): number =>
    c[key] === undefined
      ? num(localStats[key])
      : Math.max(0, num(c[key]) + num(localStats[key]) - num(b[key]));

  const xp = Math.max(0, num(c.xp) + num(localStats.xp) - num(b.xp));
  const xpSpent = Math.max(0, num(c.xpSpent) + num(localStats.xpSpent) - num(b.xpSpent));
  const level = calculateLevelFromXP(getLifetimeXp({ xp, xpSpent }));

  const lives = clamp(
    num(c.lives, MAX_LIVES) + num(localStats.lives, MAX_LIVES) - num(b.lives, MAX_LIVES),
    0,
    MAX_LIVES
  );
  const livesFull = lives >= MAX_LIVES;

  const localDay = localStats.lastPracticeDate || '';
  const cloudDay = c.lastPracticeDate || '';
  const cloudToday = num(c.todayPracticeMinutes);
  const localToday = num(localStats.todayPracticeMinutes);
  let todayPracticeMinutes = localDay > cloudDay ? localToday : cloudToday;
  if (localDay === cloudDay) {
    const baseToday = b.lastPracticeDate === localDay ? num(b.todayPracticeMinutes) : 0;
    todayPracticeMinutes = Math.max(localToday, cloudToday, cloudToday + localToday - baseToday);
  }

  const lessons = [...(localStats.recentLessons || []), ...(c.recentLessons || [])];
  const recentLessons = lessons
    .filter((entry, index) => lessons.findIndex((other) => other.id === entry.id) === index)
    .sort((x, y) => (Number(y.id.split('-').pop()) || 0) - (Number(x.id.split('-').pop()) || 0))
    .slice(0, 5);

  const cloudUnlocked = (c.badges || []).filter((badge) => badge.unlocked);
  const badges = (localStats.badges || []).map((badge) =>
    badge.unlocked ? badge : cloudUnlocked.find((other) => other.id === badge.id) || badge
  );

  return {
    ...c,
    ...localStats,
    name: pick(localStats.name, b.name, c.name),
    avatarUrl: pick(localStats.avatarUrl, b.avatarUrl, c.avatarUrl),
    vocalRange: pick(localStats.vocalRange, b.vocalRange, c.vocalRange),
    vocalRangeData: pick(localStats.vocalRangeData, b.vocalRangeData, c.vocalRangeData),
    dailyGoalMinutes: pick(localStats.dailyGoalMinutes, b.dailyGoalMinutes, c.dailyGoalMinutes),
    xp,
    xpSpent,
    level: level.level,
    levelTitle: level.levelTitle,
    maxXP: level.maxXP,
    streak: mergeStreak({ ...local, stats: localStats }, base, cloud).streak,
    streakFreezes: clamp(
      num(c.streakFreezes) + num(localStats.streakFreezes) - num(b.streakFreezes),
      0,
      MAX_STREAK_FREEZES
    ),
    lives,
    lastLifeLostAt: livesFull
      ? null
      : pick(localStats.lastLifeLostAt ?? null, b.lastLifeLostAt ?? null, c.lastLifeLostAt) ?? Date.now(),
    lifePurchaseCount: livesFull ? 0 : Math.max(num(localStats.lifePurchaseCount), num(c.lifePurchaseCount)),
    hasUsedCourtesySong: livesFull
      ? false
      : pick(Boolean(localStats.hasUsedCourtesySong), Boolean(b.hasUsedCourtesySong), c.hasUsedCourtesySong),
    lessonsCompleted: add('lessonsCompleted'),
    practiceMinutes: add('practiceMinutes'),
    todayPracticeMinutes,
    lastPracticeDate: localDay > cloudDay ? localDay : cloudDay,
    recentLessons,
    badges,
  };
}

/** El rango vocal, su clasificación y el género van juntos: se eligen en bloque */
export function mergeVocalRange(
  local: ProgressSnapshot,
  base: ProgressSnapshot,
  cloud: ProgressSnapshot
): Pick<ProgressSnapshot, 'vocalRange' | 'vocalRangeClassification' | 'voiceGender'> {
  const group = (s: ProgressSnapshot) => [s.vocalRange, s.vocalRangeClassification, s.voiceGender];
  const localChanged = JSON.stringify(group(local)) !== JSON.stringify(group(base));
  const [first, second] = localChanged ? [local, cloud] : [cloud, local];
  return {
    vocalRange: first.vocalRange ?? second.vocalRange,
    vocalRangeClassification: first.vocalRangeClassification ?? second.vocalRangeClassification,
    voiceGender: first.voiceGender ?? second.voiceGender,
  };
}

const STATUS_RANK: Record<string, number> = { locked: 0, current: 1, completed: 2 };
type StoredUnit = { nodes?: { id: string; status: string }[] };

function parseList(raw: string | null): StoredUnit[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Unión de lecciones: cada una conserva su estado más avanzado */
export function mergeUnitsRaw(localRaw: string | null, cloudValue: unknown): string | null {
  const cloudRaw = asText(cloudValue);
  const local = parseList(localRaw);
  const cloud = parseList(cloudRaw);
  if (!cloud) return localRaw;
  if (!local) return cloudRaw;
  const cloudStatus = new Map(cloud.flatMap((u) => u.nodes || []).map((n) => [n.id, n.status]));
  return JSON.stringify(
    local.map((unit) => ({
      ...unit,
      nodes: (unit.nodes || []).map((node) => {
        const other = cloudStatus.get(node.id);
        return other && (STATUS_RANK[other] ?? 0) > (STATUS_RANK[node.status] ?? 0) ? { ...node, status: other } : node;
      }),
    }))
  );
}

type StoredQuests = {
  date: string;
  quests: { id: string; progress: number; completed: boolean; claimed: boolean }[];
  bonusChestClaimed: boolean;
};

function parseQuests(raw: string | null): StoredQuests | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed?.date === 'string' && Array.isArray(parsed.quests) ? parsed : null;
  } catch {
    return null;
  }
}

/** Misiones del mismo día: el mayor avance, y lo ya cobrado sigue cobrado. De días distintos, el más reciente */
export function mergeQuestsRaw(localRaw: string | null, cloudValue: unknown): string | null {
  const cloudRaw = asText(cloudValue);
  const local = parseQuests(localRaw);
  const cloud = parseQuests(cloudRaw);
  if (!cloud) return localRaw;
  if (!local) return cloudRaw;
  if (local.date !== cloud.date) return local.date > cloud.date ? localRaw : cloudRaw;
  return JSON.stringify({
    ...local,
    bonusChestClaimed: Boolean(local.bonusChestClaimed || cloud.bonusChestClaimed),
    quests: local.quests.map((quest) => {
      const other = cloud.quests.find((q) => q.id === quest.id);
      if (!other) return quest;
      return {
        ...quest,
        progress: Math.max(num(quest.progress), num(other.progress)),
        completed: Boolean(quest.completed || other.completed),
        claimed: Boolean(quest.claimed || other.claimed),
      };
    }),
  });
}
