import { NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/authSession';
import { d1Db } from '@/lib/d1Client';
import { checkRateLimitDistributed, sanitizeString } from '@/lib/securityService';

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

    const body = await req.json();
    const rawCode = typeof body.code === 'string' ? body.code.trim().toUpperCase().slice(0, 32) : '';
    const cleanName = sanitizeString(body.name || authUser.name, 80);
    if (!rawCode || !cleanName) {
      return NextResponse.json({ error: 'code y name son requeridos' }, { status: 400 });
    }

    const clampInt = (v: unknown, min: number, max: number, fallback?: number) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;

    const singer = await d1Db.upsertSinger({
      code: rawCode,
      name: cleanName,
      avatar_url: typeof body.avatarUrl === 'string' && body.avatarUrl.length <= 512 ? body.avatarUrl : undefined,
      level: clampInt(body.level, 1, 20),
      level_title: body.levelTitle ? sanitizeString(body.levelTitle, 60) : undefined,
      streak: clampInt(body.streak, 0, 10000),
      xp_this_week: clampInt(body.xpThisWeek, 0, 1000000),
      total_xp: clampInt(body.totalXp, 0, 1000000),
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
