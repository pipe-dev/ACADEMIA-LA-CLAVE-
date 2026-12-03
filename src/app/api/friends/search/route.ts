import { NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/authSession';
import { d1Db } from '@/lib/d1Client';
import { checkRateLimitDistributed } from '@/lib/securityService';

export async function POST(req: Request) {
  try {
    const authUser = await getAuthUser(req);
    if (!authUser) {
      return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
    }

    const rate = await checkRateLimitDistributed(`friends_search_${authUser.id}`, 30, 60000);
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Demasiadas busquedas seguidas.' }, { status: 429 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Cuerpo JSON invalido.' }, { status: 400 });
    }
    const code = typeof body.code === 'string' ? body.code.trim().toUpperCase().slice(0, 32) : '';

    if (!code) {
      return NextResponse.json({ error: 'Codigo de amigo requerido' }, { status: 400 });
    }

    const singer = await d1Db.getSinger(code);

    if (!singer) {
      return NextResponse.json({ found: false, message: 'Cantante no encontrado con ese codigo' });
    }

    return NextResponse.json({
      found: true,
      singer: {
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
      }
    });
  } catch {
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
