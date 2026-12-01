import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/authSession';
import { userDb } from '@/lib/userDb';
import { checkRateLimitDistributed, sanitizeString } from '@/lib/securityService';
import { calculateLevelFromXP } from '@/utils/levelHelper';

export async function GET(request: NextRequest) {
  try {
    const user = await getAuthUser(request);
    if (!user) {
      return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
    }

    const progress = await userDb.getUserProgress(user.id);
    return NextResponse.json({
      success: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
      },
      progress: progress || null,
    }, {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      }
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await getAuthUser(request);
    if (!user) {
      return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
    }

    const rate = await checkRateLimitDistributed(`progress_${user.id}`, 60, 60000);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Demasiadas sincronizaciones seguidas. Operacion pausada brevemente.' },
        { status: 429 }
      );
    }

    const body = await request.json();
    const { xp, level, streak, progressData, name: bodyName } = body;

    let targetName = typeof bodyName === 'string' && bodyName.trim() ? bodyName.trim() : null;
    if (!targetName && progressData) {
      try {
        const parsed = typeof progressData === 'string' ? JSON.parse(progressData) : progressData;
        const uStats = parsed.userStats || parsed;
        if (uStats?.name && typeof uStats.name === 'string' && uStats.name.trim() && uStats.name !== 'Alex') {
          targetName = uStats.name.trim();
        }
      } catch {}
    }

    if (targetName) {
      targetName = sanitizeString(targetName, 80);
    }
    if (targetName && targetName !== user.name) {
      await userDb.updateUser(user.id, { name: targetName }).catch(() => {});
    }

    const rawData = typeof progressData === 'string' ? progressData : JSON.stringify(progressData || {});
    // Enforce max 500KB payload to prevent bombing (Pillar 4)
    if (rawData.length > 500000) {
      return NextResponse.json({ error: 'Datos de progreso exceden el limite maximo permitido.' }, { status: 413 });
    }

    let parsedObj: unknown;
    try {
      parsedObj = JSON.parse(rawData);
    } catch {
      return NextResponse.json({ error: 'progressData JSON invalido.' }, { status: 400 });
    }
    if (!parsedObj || typeof parsedObj !== 'object' || Array.isArray(parsedObj)) {
      return NextResponse.json({ error: 'progressData debe ser un objeto JSON valido.' }, { status: 400 });
    }

    const sanitizedXp =
      typeof xp === 'number' && Number.isFinite(xp)
        ? Math.min(1_000_000, Math.max(0, Math.round(xp)))
        : 0;
    const sanitizedStreak =
      typeof streak === 'number' && Number.isFinite(streak)
        ? Math.min(10_000, Math.max(0, Math.round(streak)))
        : 0;
    const computedLevel = calculateLevelFromXP(sanitizedXp).level;

    const saved = await userDb.saveUserProgress({
      userId: user.id,
      userEmail: user.email,
      xp: sanitizedXp,
      level: computedLevel,
      streak: sanitizedStreak,
      progressData: rawData,
    });

    return NextResponse.json({
      success: true,
      progress: saved,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
