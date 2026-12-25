import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/authSession';
import { userDb } from '@/lib/userDb';
import { checkRateLimitDistributed, sanitizeString } from '@/lib/securityService';
import { calculateLevelFromXP, getLifetimeXp } from '@/utils/levelHelper';

const PRIVILEGE_AND_PROTO_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'role',
  'isAdmin',
  'expiresAt',
  'expires_at',
  'status',
  'access_key',
  'token_version',
]);

function stripPrivilegedKeys(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripPrivilegedKeys(item, depth + 1));
  }
  const cleanObj: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (PRIVILEGE_AND_PROTO_KEYS.has(key)) continue;
    cleanObj[key] = stripPrivilegedKeys(val, depth + 1);
  }
  return cleanObj;
}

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
        'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      }
    });
  } catch (err: any) {
    console.error('[user/progress GET] Error:', err);
    return NextResponse.json({ error: 'Error interno al consultar el progreso.' }, { status: 500 });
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

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Cuerpo JSON invalido.' }, { status: 400 });
    }

    const { xp, streak, progressData, name: bodyName, baseVersion } = body as Record<string, unknown>;

    if (baseVersion !== undefined && baseVersion !== null && (typeof baseVersion !== 'string' || baseVersion.length > 40)) {
      return NextResponse.json({ error: 'baseVersion invalido.' }, { status: 400 });
    }

    if (xp !== undefined && (typeof xp !== 'number' || !Number.isFinite(xp) || xp < 0 || xp > 1_000_000)) {
      return NextResponse.json(
        { error: 'xp debe ser un numero finito entre 0 y 1000000.' },
        { status: 400 }
      );
    }
    if (streak !== undefined && (typeof streak !== 'number' || !Number.isFinite(streak) || streak < 0 || streak > 10_000)) {
      return NextResponse.json(
        { error: 'streak debe ser un numero finito entre 0 y 10000.' },
        { status: 400 }
      );
    }

    let targetName = typeof bodyName === 'string' && bodyName.trim() ? bodyName.trim() : null;
    if (!targetName && progressData) {
      try {
        const parsed = typeof progressData === 'string' ? JSON.parse(progressData) : progressData;
        const uStats = parsed?.userStats || parsed;
        if (uStats?.name && typeof uStats.name === 'string' && uStats.name.trim() && uStats.name !== 'Alex') {
          targetName = uStats.name.trim();
        }
      } catch {}
    }

    if (targetName) {
      targetName = sanitizeString(targetName, 80);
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

    const sanitizedProgressData = JSON.stringify(stripPrivilegedKeys(parsedObj));
    if (sanitizedProgressData.length > 500000) {
      return NextResponse.json({ error: 'Datos de progreso exceden el limite maximo permitido.' }, { status: 413 });
    }

    const sanitizedXp = typeof xp === 'number' ? Math.round(xp) : 0;
    const sanitizedStreak = typeof streak === 'number' ? Math.round(streak) : 0;
    // El nivel incluye el XP gastado en la tienda, igual que en la app
    const rawSpent = (parsedObj as { userStats?: { xpSpent?: unknown } }).userStats?.xpSpent;
    const xpSpent = typeof rawSpent === 'number' && Number.isFinite(rawSpent) ? Math.min(1_000_000, Math.max(0, rawSpent)) : 0;
    const computedLevel = calculateLevelFromXP(getLifetimeXp({ xp: sanitizedXp, xpSpent })).level;

    const record = {
      userId: user.id,
      userEmail: user.email,
      xp: sanitizedXp,
      level: computedLevel,
      streak: sanitizedStreak,
      progressData: sanitizedProgressData,
    };
    // Sin baseVersion escribe una app abierta antes de esta versión: se acepta como hasta ahora
    const saved =
      baseVersion === undefined
        ? await userDb.saveUserProgress(record)
        : await userDb.saveUserProgressIfUnchanged(record, baseVersion);
    if (!saved) {
      return NextResponse.json(
        {
          error: 'El progreso cambio en otro dispositivo.',
          code: 'PROGRESS_CONFLICT',
          progress: await userDb.getUserProgress(user.id),
        },
        { status: 409, headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, private' } }
      );
    }

    // Solo con el guardado aceptado: un dispositivo atrasado no debe deshacer un cambio de nombre
    if (targetName && targetName !== user.name) {
      await userDb.updateUser(user.id, { name: targetName }).catch(() => {});
    }

    return NextResponse.json({
      success: true,
      progress: saved,
    });
  } catch (err: any) {
    console.error('[user/progress POST] Error:', err);
    return NextResponse.json({ error: 'Error interno al guardar el progreso.' }, { status: 500 });
  }
}
