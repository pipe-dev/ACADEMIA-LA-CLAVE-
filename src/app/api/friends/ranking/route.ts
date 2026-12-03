import { NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/authSession';
import { d1Db, SingerRow } from '@/lib/d1Client';
import { checkRateLimitDistributed } from '@/lib/securityService';

export async function POST(req: Request) {
  try {
    const authUser = await getAuthUser(req);
    if (!authUser) {
      return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
    }

    const rate = await checkRateLimitDistributed(`friends_ranking_${authUser.id}`, 40, 60000);
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Demasiadas solicitudes.' }, { status: 429 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Cuerpo JSON invalido.' }, { status: 400 });
    }
    const rawCodes: unknown[] = Array.isArray(body.codes) ? body.codes : [];
    const codes = rawCodes
      .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
      .map((c) => c.trim().toUpperCase().slice(0, 32))
      .slice(0, 50);

    if (codes.length === 0) {
      return NextResponse.json({ friends: [] });
    }

    const rows = await d1Db.getSingersByCodes(codes);

    const friends = rows.map((singer: SingerRow) => ({
      id: `friend_${singer.code}`,
      code: singer.code,
      name: singer.name,
      avatar: singer.avatar_url,
      level: singer.level,
      levelTitle: singer.level_title,
      streak: singer.streak,
      xpThisWeek: singer.xp_this_week,
      totalXp: singer.total_xp,
      vocalRange: singer.vocal_range,
      statusText: singer.status_text,
      stabilityScore: singer.stability_score,
      lessonsCompleted: singer.lessons_completed,
      practiceMinutes: singer.practice_minutes,
      badgesCount: singer.badges_count,
      isOnline: true
    }));

    return NextResponse.json({ success: true, friends });
  } catch {
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
