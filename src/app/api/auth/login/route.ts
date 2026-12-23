import { NextRequest, NextResponse, after } from 'next/server';
import { signJwt, getJwtSecret } from '@/lib/jwt';
import { isProductionRuntime } from '@/lib/d1Binding';
import { userDb, computeUserEffectiveStatus } from '@/lib/userDb';
import { checkRateLimitDistributed, getClientIp, sanitizeEmail, timingSafeEqualString } from '@/lib/securityService';

export async function POST(request: NextRequest) {
  try {
    const clientIp = getClientIp(request.headers);
    const rateLimit = await checkRateLimitDistributed(`login_${clientIp}`, 15, 60000);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Demasiados intentos de acceso. Espera 1 minuto antes de reintentar.' },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => null);
    const rawUsername = body?.username;
    const rawKey = body?.key;

    if (typeof rawUsername !== 'string' || typeof rawKey !== 'string') {
      return NextResponse.json(
        { error: 'Usuario y clave de acceso requeridos.' },
        { status: 400 }
      );
    }

    if (rawUsername.length > 150 || rawKey.length > 200) {
      return NextResponse.json(
        { error: 'Credenciales exceden la longitud permitida.' },
        { status: 400 }
      );
    }

    const cleanUsername = sanitizeEmail(rawUsername);
    const normalizedLookupKey = rawUsername.trim().toLowerCase().slice(0, 80);
    const cleanKey = rawKey.trim();

    if (!cleanUsername || !normalizedLookupKey || !cleanKey) {
      return NextResponse.json(
        { error: 'Usuario y clave de acceso requeridos.' },
        { status: 400 }
      );
    }

    // Per-lookup distributed throttle before the user lookup to curb distributed brute-force
    const lookupRate = await checkRateLimitDistributed(`login_lookup_${normalizedLookupKey}`, 10, 300000);
    if (!lookupRate.allowed) {
      return NextResponse.json(
        { error: 'Demasiados intentos sobre esta cuenta. Espera unos minutos antes de reintentar.' },
        { status: 429 }
      );
    }

    // 1. Look up user in centralized database (Cloudflare D1). Login is by email only.
    const user = await userDb.getUserByEmail(cleanUsername);

    const inputKeyNormalized = cleanKey.toUpperCase();

    if (!user) {
      timingSafeEqualString('DUMMY_PLACEHOLDER_KEY', inputKeyNormalized);
      return NextResponse.json(
        { error: 'Usuario no encontrado o credenciales incorrectas.', code: 'INVALID_CREDENTIALS' },
        { status: 401 }
      );
    }

    // 2. Verify access key BEFORE checking account status to prevent unauthenticated account enumeration
    const userKeyNormalized = (user.access_key || '').trim().toUpperCase();
    if (!timingSafeEqualString(userKeyNormalized, inputKeyNormalized)) {
      const accountFailRate = await checkRateLimitDistributed(`login_acct_${user.id}`, 10, 300000);
      if (!accountFailRate.allowed) {
        return NextResponse.json(
          { error: 'Demasiados intentos sobre esta cuenta. Espera unos minutos antes de reintentar.' },
          { status: 429 }
        );
      }
      return NextResponse.json(
        { error: 'Usuario no encontrado o credenciales incorrectas.', code: 'INVALID_CREDENTIALS' },
        { status: 401 }
      );
    }

    // 3. Check blocked and expired status only after authenticating credentials
    const statusInfo = computeUserEffectiveStatus(user);

    if (statusInfo.isBlocked) {
      return NextResponse.json(
        {
          error: 'Esta cuenta ha sido bloqueada o suspendida por administración. Por favor contacta a la academia para reactivar tu acceso.',
          code: 'ACCOUNT_BLOCKED',
          reason: 'blocked',
        },
        { status: 403 }
      );
    }

    if (statusInfo.isExpired || statusInfo.daysRemaining <= 0) {
      const formattedExpiry = user.expires_at ? new Date(user.expires_at).toLocaleDateString('es-CO', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }) : 'fecha no especificada';
      return NextResponse.json(
        {
          error: `Tu periodo de membresía ha expirado (venció el ${formattedExpiry}). Por favor contacta a la academia para renovar tus días de acceso.`,
          code: 'ACCOUNT_EXPIRED',
          reason: 'expired',
          expiresAt: user.expires_at,
        },
        { status: 403 }
      );
    }

    // Update last login after the response without delaying it. `after` registers the write with the
    // platform waitUntil (Cloudflare ctx.waitUntil via OpenNext), so the Worker doesn't cancel it.
    const lastLoginUserId = user.id;
    const lastLoginAt = new Date().toISOString();
    after(() =>
      userDb.updateUser(lastLoginUserId, { last_login_at: lastLoginAt }).catch((err) => {
        console.warn('Could not update last_login_at:', err);
      })
    );

    const tokenExp = Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60; // 30 days
    const tokenPayload = {
      sub: user.email,
      userId: user.id,
      role: user.role,
      tv: typeof user.token_version === 'number' ? user.token_version : 1,
      exp: tokenExp,
      expiresAt: user.expires_at,
    };

    const token = await signJwt(tokenPayload, getJwtSecret());

    const response = NextResponse.json({
      success: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        expiresAt: user.expires_at,
        daysRemaining: statusInfo.daysRemaining,
        role: user.role,
      },
    });

    const proto = request.headers.get('x-forwarded-proto') || request.nextUrl.protocol.replace(':', '');
    const isHttps = proto === 'https' || isProductionRuntime();

    // Hardened secure cookie
    response.cookies.set('afinapp_session', token, {
      httpOnly: true,
      secure: isHttps,
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60,
    });

    return response;
  } catch (error: any) {
    console.error('Login error:', error);
    return NextResponse.json(
      { error: 'Ha ocurrido un error interno del servidor.' },
      { status: 500 }
    );
  }
}
