import { NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/authSession';
import { d1Db } from '@/lib/d1Client';
import { userDb } from '@/lib/userDb';
import { checkRateLimitDistributed, sanitizeString } from '@/lib/securityService';
import { getLevelTitle } from '@/utils/levelHelper';

function sanitizeAvatarUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return undefined;
  if (/^\/avatars\/[a-z0-9._-]+$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
      return parsed.toString();
    }
  } catch {}
  return undefined;
}

export async function POST(req: Request) {
  try {
    const authUser = await getAuthUser(req);
    if (!authUser) {
      return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
    }

    const rate = await checkRateLimitDistributed(`friends_profile_${authUser.id}`, 30, 60000);
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Demasiadas solicitudes.' }, { status: 429 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Cuerpo JSON invalido.' }, { status: 400 });
    }

    const rawCode = typeof body.code === 'string' ? body.code.trim().toUpperCase().slice(0, 32) : '';
    const ownership = await d1Db.getOrClaimUserSingerCode(authUser.id, rawCode);
    if (!ownership.ok) {
      return NextResponse.json({ error: ownership.error }, { status: 403 });
    }

    const cleanName = sanitizeString(authUser.name || body.name, 80) || 'Cantante';
    const clampInt = (v: unknown, min: number, max: number, fallback?: number) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;

    // Derive core progression metrics from authenticated server-side user_progress
    // and preserve accumulated social/duel XP without clobbering downward.
    const [dbProgress, existingSinger] = await Promise.all([
      userDb.getUserProgress(authUser.id).catch(() => null),
      d1Db.getSinger(ownership.code).catch(() => null),
    ]);
    const serverLevel = dbProgress?.level ? Math.min(20, Math.max(1, dbProgress.level)) : 1;
    const serverXp = dbProgress?.xp ? Math.min(1_000_000, Math.max(0, dbProgress.xp)) : 0;
    const serverStreak = dbProgress?.streak ? Math.min(10_000, Math.max(0, dbProgress.streak)) : 0;
    const preservedWeeklyXp = Math.max(serverXp, existingSinger?.xp_this_week ?? 0);
    const preservedTotalXp = Math.max(serverXp, existingSinger?.total_xp ?? 0);

    const singer = await d1Db.upsertSinger({
      code: ownership.code,
      name: cleanName,
      avatar_url: sanitizeAvatarUrl(body.avatarUrl),
      level: serverLevel,
      level_title: getLevelTitle(serverLevel),
      streak: serverStreak,
      xp_this_week: preservedWeeklyXp,
      total_xp: preservedTotalXp,
      vocal_range: body.vocalRange ? sanitizeString(body.vocalRange, 80) : undefined,
      status_text: body.statusText ? sanitizeString(body.statusText, 120) : undefined,
      stability_score: clampInt(body.stabilityScore, 0, 100),
      lessons_completed: clampInt(body.lessonsCompleted, 0, 10000),
      practice_minutes: clampInt(body.practiceMinutes, 0, 1000000),
      badges_count: clampInt(body.badgesCount, 0, 50),
    });

    return NextResponse.json({ success: true, singer });
  } catch {
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
