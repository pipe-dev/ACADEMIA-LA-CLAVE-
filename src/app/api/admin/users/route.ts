import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdminAuth, getCorsHeaders } from '@/lib/adminAuth';
import { userDb, computeUserEffectiveStatus, DuplicateEmailError } from '@/lib/userDb';
import { sanitizeString, sanitizeEmail, sanitizeAccessKey } from '@/lib/securityService';

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function GET(request: NextRequest) {
  const authError = await requireAdminAuth(request, { scope: 'admin_users', maxRequests: 60, windowMs: 60000 });
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);
    const search = searchParams.get('q') || undefined;

    const rawUsers = await userDb.listUsersWithProgress(search);

    let activeCount = 0;
    let expiredCount = 0;
    let blockedCount = 0;

    const usersWithMeta = rawUsers.map((u) => {
      const computed = computeUserEffectiveStatus(u);
      if (computed.status === 'active') activeCount++;
      else if (computed.status === 'expired') expiredCount++;
      else if (computed.status === 'blocked') blockedCount++;

      const { xp, level, streak, progress_updated_at, ...userFields } = u;

      return {
        ...userFields,
        effectiveStatus: computed.status,
        daysRemaining: computed.daysRemaining,
        progress: progress_updated_at
          ? {
              xp,
              level,
              streak,
              updatedAt: progress_updated_at,
            }
          : null,
      };
    });

    return NextResponse.json({
      success: true,
      users: usersWithMeta,
      stats: {
        total: rawUsers.length,
        active: activeCount,
        expired: expiredCount,
        blocked: blockedCount,
      },
    }, { headers: getCorsHeaders(request) });
  } catch (err: any) {
    console.error('[admin/users GET] Error:', err);
    return NextResponse.json(
      { error: 'Error al listar usuarios.' },
      { status: 500, headers: getCorsHeaders(request) }
    );
  }
}

export async function POST(request: NextRequest) {
  const authError = await requireAdminAuth(request, { scope: 'admin_users', maxRequests: 60, windowMs: 60000 });
  if (authError) return authError;

  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Cuerpo JSON invalido.' }, { status: 400, headers: getCorsHeaders(request) });
    }
    const { name, email, access_key, daysDuration, notes } = body;

    const cleanName = sanitizeString(name, 80);
    const cleanEmail = sanitizeEmail(email);

    if (!cleanName) {
      return NextResponse.json({ error: 'El nombre es requerido.' }, { status: 400, headers: getCorsHeaders(request) });
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return NextResponse.json({ error: 'El correo electronico es invalido o requerido.' }, { status: 400, headers: getCorsHeaders(request) });
    }

    const existing = await userDb.getUserByEmail(cleanEmail);
    if (existing) {
      return NextResponse.json(
        { error: 'Ya existe un alumno registrado con este correo electronico.' },
        { status: 409, headers: getCorsHeaders(request) }
      );
    }

    let finalKey = sanitizeAccessKey(access_key);
    if (!finalKey) {
      finalKey = `CANT-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    }

    if (
      daysDuration !== undefined &&
      (typeof daysDuration !== 'number' || !Number.isFinite(daysDuration) || daysDuration <= 0 || daysDuration > 3650)
    ) {
      return NextResponse.json(
        { error: 'La duracion en dias debe ser un numero entre 1 y 3650.' },
        { status: 400, headers: getCorsHeaders(request) }
      );
    }

    const safeDays =
      typeof daysDuration === 'number' ? Math.max(1, Math.floor(daysDuration)) : 30;
    const cleanNotes = sanitizeString(notes, 300);

    const created = await userDb.createUser({
      name: cleanName,
      email: cleanEmail,
      access_key: finalKey,
      daysDuration: safeDays,
      notes: cleanNotes,
      role: 'student',
    });

    const computed = computeUserEffectiveStatus(created);

    return NextResponse.json({
      success: true,
      user: {
        ...created,
        effectiveStatus: computed.status,
        daysRemaining: computed.daysRemaining,
      },
    }, { headers: getCorsHeaders(request) });
  } catch (err: any) {
    if (err instanceof DuplicateEmailError) {
      return NextResponse.json(
        { error: 'Ya existe un alumno registrado con este correo electronico.' },
        { status: 409, headers: getCorsHeaders(request) }
      );
    }
    console.error('[admin/users POST] Error:', err);
    return NextResponse.json(
      { error: 'Error al crear alumno.' },
      { status: 500, headers: getCorsHeaders(request) }
    );
  }
}
