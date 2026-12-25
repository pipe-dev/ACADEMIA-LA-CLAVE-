import { NextRequest, NextResponse } from 'next/server';
import { requireAdminAuth, getCorsHeaders } from '@/lib/adminAuth';
import { userDb, computeUserEffectiveStatus, DuplicateEmailError } from '@/lib/userDb';
import { sanitizeString, sanitizeEmail, sanitizeAccessKey } from '@/lib/securityService';
import { LEVEL_TIERS, MAX_APP_LEVEL, calculateLevelFromXP, getLevelTitle, getLifetimeXp } from '@/utils/levelHelper';

interface RouteContext {
  params: Promise<{ id: string }>;
}

function parseFiniteInt(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.floor(value) : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.floor(parsed) : null;
  }
  return null;
}

function buildSynchronizedProgressData(
  rawProgressData: string | undefined,
  nextXp: number,
  nextLevel: number,
  nextStreak: number
): string {
  let parsed: Record<string, any> = {};
  if (rawProgressData) {
    try {
      const candidate = JSON.parse(rawProgressData);
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate;
      }
    } catch {
      parsed = {};
    }
  }

  const tier =
    LEVEL_TIERS.find((t) => t.level === nextLevel) ||
    LEVEL_TIERS[LEVEL_TIERS.length - 1];
  const existingStats =
    parsed.userStats && typeof parsed.userStats === 'object' && !Array.isArray(parsed.userStats)
      ? parsed.userStats
      : {};

  // La app recalcula el nivel con xp + xpSpent: si el admin fija otro nivel, lo gastado deja de contar
  const keepsSpent =
    calculateLevelFromXP(getLifetimeXp({ xp: nextXp, xpSpent: existingStats.xpSpent })).level === nextLevel;

  parsed.userStats = {
    ...existingStats,
    xpSpent: keepsSpent ? existingStats.xpSpent ?? 0 : 0,
    xp: nextXp,
    level: nextLevel,
    maxXP: tier.nextLevelXP,
    levelTitle: getLevelTitle(nextLevel),
    streak: nextStreak,
  };

  return JSON.stringify(parsed);
}

function withProgressName(rawProgressData: string, name: string): string {
  try {
    const parsed = JSON.parse(rawProgressData);
    if (!parsed?.userStats || typeof parsed.userStats !== 'object') return rawProgressData;
    return JSON.stringify({ ...parsed, userStats: { ...parsed.userStats, name } });
  } catch {
    return rawProgressData;
  }
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const authError = await requireAdminAuth(request, { scope: 'admin_user_patch', maxRequests: 60, windowMs: 60000 });
  if (authError) return authError;

  try {
    const { id } = await context.params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400, headers: getCorsHeaders(request) });
    }
    const { action, days, ...updates } = body;

    const user = await userDb.getUserById(id);
    if (!user) {
      return NextResponse.json({ error: 'Usuario no encontrado.' }, { status: 404, headers: getCorsHeaders(request) });
    }

    let updated = null;

    if (action === 'renew') {
      if (days !== undefined && (typeof days !== 'number' || !Number.isFinite(days) || days <= 0 || days > 3650)) {
        return NextResponse.json({ error: 'days debe ser un número entre 1 y 3650.' }, { status: 400, headers: getCorsHeaders(request) });
      }
      const additionalDays = typeof days === 'number' ? Math.floor(days) : 30;
      updated = await userDb.renewUser(id, additionalDays);
    } else if (action === 'toggle_block') {
      updated = await userDb.toggleUserBlock(id);
    } else {
      const sanitizedUpdates: Record<string, any> = {};
      if (updates.name !== undefined) {
        const cleanName = sanitizeString(updates.name, 80);
        if (!cleanName) {
          return NextResponse.json({ error: 'El nombre no puede quedar vacio.' }, { status: 400, headers: getCorsHeaders(request) });
        }
        sanitizedUpdates.name = cleanName;
      }
      if (updates.notes !== undefined) sanitizedUpdates.notes = sanitizeString(updates.notes, 500);
      if (updates.email !== undefined) {
        const cleanEmail = sanitizeEmail(updates.email);
        if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
          return NextResponse.json({ error: 'El correo electronico es invalido.' }, { status: 400, headers: getCorsHeaders(request) });
        }
        sanitizedUpdates.email = cleanEmail;
      }
      if (updates.access_key !== undefined) {
        const cleanKey = sanitizeAccessKey(updates.access_key);
        if (!cleanKey) {
          return NextResponse.json({ error: 'La clave de acceso no puede quedar vacia.' }, { status: 400, headers: getCorsHeaders(request) });
        }
        sanitizedUpdates.access_key = cleanKey;
      }
      if (updates.status !== undefined) {
        if (updates.status !== 'active' && updates.status !== 'blocked') {
          return NextResponse.json({ error: 'Estado de usuario invalido.' }, { status: 400, headers: getCorsHeaders(request) });
        }
        sanitizedUpdates.status = updates.status;
      }
      if (updates.role !== undefined) {
        if (updates.role !== 'student' && updates.role !== 'admin') {
          return NextResponse.json({ error: 'Rol de usuario invalido.' }, { status: 400, headers: getCorsHeaders(request) });
        }
        sanitizedUpdates.role = updates.role;
      }

      // Sumatoria acumulativa de dias cuando hay dias restantes
      if (updates.addDays !== undefined) {
        const parsedAddDays = parseFiniteInt(updates.addDays);
        if (parsedAddDays === null || parsedAddDays <= 0 || parsedAddDays > 3650) {
          return NextResponse.json({ error: 'addDays debe ser un entero positivo entre 1 y 3650.' }, { status: 400, headers: getCorsHeaders(request) });
        }
        const currentExpiry = new Date(user.expires_at).getTime();
        const now = Date.now();
        const baseTime = Number.isFinite(currentExpiry) && currentExpiry > now ? currentExpiry : now;
        sanitizedUpdates.expires_at = new Date(
          baseTime + parsedAddDays * 24 * 60 * 60 * 1000
        ).toISOString();
        sanitizedUpdates.status = 'active';
      } else if (updates.expires_at !== undefined && updates.expires_at !== null && updates.expires_at !== '') {
        const parsedExpiry = new Date(updates.expires_at);
        const maxExpiryMs = Date.now() + 3650 * 24 * 60 * 60 * 1000;
        if (Number.isNaN(parsedExpiry.getTime()) || parsedExpiry.getTime() > maxExpiryMs) {
          return NextResponse.json({ error: 'Fecha de expiración (expires_at) inválida o fuera de rango.' }, { status: 400, headers: getCorsHeaders(request) });
        }
        sanitizedUpdates.expires_at = parsedExpiry.toISOString();
      }

      const hasProgressUpdates =
        updates.level !== undefined ||
        updates.xp !== undefined ||
        updates.streak !== undefined;

      let nextXp: number | null = null;
      let nextLevel: number | null = null;
      let nextStreak: number | null = null;

      if (hasProgressUpdates) {
        if (updates.xp !== undefined) {
          const parsedXp = parseFiniteInt(updates.xp);
          if (parsedXp === null || parsedXp < 0 || parsedXp > 1_000_000) {
            return NextResponse.json({ error: 'El valor de xp debe ser un número entre 0 y 1000000.' }, { status: 400, headers: getCorsHeaders(request) });
          }
          nextXp = parsedXp;
        }
        if (updates.level !== undefined) {
          const parsedLevel = parseFiniteInt(updates.level);
          if (parsedLevel === null || parsedLevel < 1 || parsedLevel > MAX_APP_LEVEL) {
            return NextResponse.json({ error: `El valor de level debe estar entre 1 y ${MAX_APP_LEVEL}.` }, { status: 400, headers: getCorsHeaders(request) });
          }
          nextLevel = parsedLevel;
        }
        if (updates.streak !== undefined) {
          const parsedStreak = parseFiniteInt(updates.streak);
          if (parsedStreak === null || parsedStreak < 0 || parsedStreak > 10_000) {
            return NextResponse.json({ error: 'El valor de streak debe ser un número entre 0 y 10000.' }, { status: 400, headers: getCorsHeaders(request) });
          }
          nextStreak = parsedStreak;
        }
      }

      updated = await userDb.updateUser(id, sanitizedUpdates);

      // Edicion sincronizada de nombre, nivel, XP, racha y userStats dentro de progress_data.
      // Si el alumno guarda a la vez, se relee y se reaplica para no perder ninguno de los dos cambios.
      if (updated && (hasProgressUpdates || sanitizedUpdates.name !== undefined)) {
        let applied = false;
        for (let attempt = 0; attempt < 5 && !applied; attempt++) {
          const existingProgress = await userDb.getUserProgress(user.id);
          if (!existingProgress && !hasProgressUpdates) break;
          const resolvedXp = nextXp !== null ? nextXp : (existingProgress?.xp ?? 0);
          const resolvedLevel =
            nextLevel !== null
              ? nextLevel
              : nextXp !== null
              ? calculateLevelFromXP(resolvedXp).level
              : (existingProgress?.level ?? 1);
          const resolvedStreak = nextStreak !== null ? nextStreak : (existingProgress?.streak ?? 0);
          let progressData = hasProgressUpdates
            ? buildSynchronizedProgressData(existingProgress?.progress_data, resolvedXp, resolvedLevel, resolvedStreak)
            : existingProgress!.progress_data;
          if (sanitizedUpdates.name !== undefined) {
            progressData = withProgressName(progressData, sanitizedUpdates.name);
          }

          const saved = await userDb.saveUserProgressIfUnchanged(
            {
              userId: user.id,
              userEmail: sanitizedUpdates.email || user.email,
              level: resolvedLevel,
              xp: resolvedXp,
              streak: resolvedStreak,
              progressData,
            },
            existingProgress?.updated_at ?? null
          );
          applied = saved !== null;
          if (!applied && attempt === 4) throw new Error('El progreso del alumno cambio durante la edicion.');
        }
      }
    }

    if (!updated) {
      return NextResponse.json({ error: 'No se pudo actualizar el usuario.' }, { status: 500, headers: getCorsHeaders(request) });
    }

    const computed = computeUserEffectiveStatus(updated);
    const progress = await userDb.getUserProgress(updated.id);

    return NextResponse.json({
      success: true,
      user: {
        ...updated,
        effectiveStatus: computed.status,
        daysRemaining: computed.daysRemaining,
        progress: progress
          ? {
              xp: progress.xp,
              level: progress.level,
              streak: progress.streak,
              updatedAt: progress.updated_at,
            }
          : null,
      },
    }, { headers: getCorsHeaders(request) });
  } catch (err: any) {
    if (err instanceof DuplicateEmailError) {
      return NextResponse.json(
        { error: err.message },
        { status: 409, headers: getCorsHeaders(request) }
      );
    }
    console.error('[admin/users PATCH] Error:', err);
    return NextResponse.json(
      { error: 'Error al actualizar usuario.' },
      { status: 500, headers: getCorsHeaders(request) }
    );
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  const authError = await requireAdminAuth(request, { scope: 'admin_user_delete', maxRequests: 30, windowMs: 60000 });
  if (authError) return authError;

  try {
    const { id } = await context.params;
    const user = await userDb.getUserById(id);
    if (!user) {
      return NextResponse.json({ error: 'Usuario no encontrado.' }, { status: 404, headers: getCorsHeaders(request) });
    }

    await userDb.deleteUser(id);

    return NextResponse.json({
      success: true,
      message: 'Usuario eliminado exitosamente.',
    }, { headers: getCorsHeaders(request) });
  } catch (err: any) {
    console.error('[admin/users DELETE] Error:', err);
    return NextResponse.json(
      { error: 'Error al eliminar usuario.' },
      { status: 500, headers: getCorsHeaders(request) }
    );
  }
}
