import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { verifyJwt, getJwtSecret, timingSafeEqualAsync } from './lib/jwt';
import { verifyYtAudioToken } from './lib/ytAudioToken';
import { executeD1Query, getD1EnvVar, isD1Configured } from './lib/d1Binding';

const PUBLIC_STATIC_ASSET_REGEX = /\.(?:svg|png|jpg|jpeg|gif|webp|ico|mp3|wav|ogg|m4a|mp4|css|js|mjs|woff2?|ttf|eot|webmanifest)$/i;

const ADMIN_PORTAL_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: https:",
  "connect-src 'self' http://localhost:* http://127.0.0.1:* https://*.workers.dev https://*.pages.dev",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const PROTECTED_API_PREFIXES = [
  '/api/user/',
  '/api/friends/',
  '/api/duel/',
  '/api/yt-audio',
  '/api/yt-search',
  '/api/itunes-search',
  '/api/lyrics',
  '/api/top-tracks',
];

async function isAdminHeaderAuthorized(request: NextRequest): Promise<boolean> {
  const secret = (getD1EnvVar('ADMIN_SECRET') || '').trim();
  if (secret.length < 8) return false;

  const headerKey = request.headers.get('x-admin-key');
  if (headerKey && (await timingSafeEqualAsync(headerKey.trim(), secret))) {
    return true;
  }

  const authHeader = request.headers.get('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (await timingSafeEqualAsync(token, secret)) {
      return true;
    }
  }

  return false;
}

type DbUserStatus = { status?: string; expires_at?: string; token_version?: number };

/** Un fallo puntual de D1 no debe sacar al alumno: se reintenta una vez antes de fallar cerrado */
async function queryDbUserStatus(userId: string): Promise<DbUserStatus | null> {
  try {
    return await readDbUserStatus(userId);
  } catch {
    return readDbUserStatus(userId);
  }
}

async function readDbUserStatus(userId: string): Promise<DbUserStatus | null> {
  try {
    const rows = await executeD1Query(
      'SELECT status, expires_at, token_version FROM users WHERE id = ? LIMIT 1',
      [userId]
    );
    return (rows[0] as { status?: string; expires_at?: string; token_version?: number }) || null;
  } catch (err: any) {
    const msg = String(err?.message || err || '').toLowerCase();
    if (msg.includes('no such column') && msg.includes('token_version')) {
      const rows = await executeD1Query(
        'SELECT status, expires_at FROM users WHERE id = ? LIMIT 1',
        [userId]
      );
      return (rows[0] as { status?: string; expires_at?: string }) || null;
    }
    throw err;
  }
}

function isTokenVersionValid(payload: any, dbUser: { token_version?: number }): boolean {
  const currentVersion = typeof dbUser.token_version === 'number' ? dbUser.token_version : 1;
  if (typeof payload?.tv === 'number' && payload.tv !== currentVersion) {
    return false;
  }
  if (payload?.tv === undefined && currentVersion > 1) {
    return false;
  }
  return true;
}

function clearCookieAndRedirect(request: NextRequest, target: string): NextResponse {
  const url = new URL(target, request.url);
  const response = NextResponse.redirect(url);
  response.cookies.delete('afinapp_session');
  return response;
}

function isProtectedUserApi(pathname: string): boolean {
  return PROTECTED_API_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname === '/admin.html') {
    const res = NextResponse.next();
    res.headers.set('X-Robots-Tag', 'noindex, nofollow');
    res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
    res.headers.set('X-Frame-Options', 'DENY');
    res.headers.set('X-Content-Type-Options', 'nosniff');
    res.headers.set('Referrer-Policy', 'no-referrer');
    res.headers.set('Content-Security-Policy', ADMIN_PORTAL_CSP);
    return res;
  }

  // 1. Allow explicit static assets (never matching arbitrary dotted API paths)
  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/sounds/') ||
    pathname.startsWith('/icons/') ||
    pathname.startsWith('/avatars/') ||
    pathname.startsWith('/images/') ||
    pathname.startsWith('/workbox') ||
    pathname === '/favicon.ico' ||
    pathname === '/manifest.json' ||
    pathname === '/sw.js' ||
    (!pathname.startsWith('/api/') && PUBLIC_STATIC_ASSET_REGEX.test(pathname))
  ) {
    return NextResponse.next();
  }

  const sessionCookie = request.cookies.get('afinapp_session')?.value;
  let sessionPayload = null;

  if (sessionCookie) {
    try {
      sessionPayload = await verifyJwt(sessionCookie, getJwtSecret());
    } catch {
      sessionPayload = null;
    }
  }

  // 2. API paths: early reject protected user APIs lacking a valid session cookie
  if (pathname.startsWith('/api/')) {
    if (pathname.startsWith('/api/upload/')) {
      const hasValidAdminHeader = await isAdminHeaderAuthorized(request);
      if ((!sessionPayload || !sessionPayload.userId) && !hasValidAdminHeader) {
        return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
      }
      return NextResponse.next();
    }
    if (isProtectedUserApi(pathname) && (!sessionPayload || !sessionPayload.userId)) {
      if (
        pathname === '/api/yt-audio' &&
        request.nextUrl.searchParams.get('mode') !== 'token'
      ) {
        const streamAuth = await verifyYtAudioToken(
          request.nextUrl.searchParams.get('st'),
          request.nextUrl.searchParams.get('videoId')
        );
        if (streamAuth) {
          return NextResponse.next();
        }
      }
      return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
    }
    return NextResponse.next();
  }

  // 3. Legacy multi-page route aliases redirect cleanly to SPA root /
  if (
    pathname.startsWith('/clases') ||
    pathname.startsWith('/afinador') ||
    pathname.startsWith('/progreso')
  ) {
    return NextResponse.redirect(new URL('/', request.url));
  }

  // 4. Login page handling (avoid redirect loops when ?reason= is set or D1 revokes token)
  if (pathname.startsWith('/login')) {
    const reason = request.nextUrl.searchParams.get('reason');
    if (reason || !sessionPayload || !sessionPayload.sub || typeof sessionPayload.userId !== 'string' || !sessionPayload.userId) {
      const response = NextResponse.next();
      // Con reason=error la sesion no se pudo comprobar: se conserva para volver a intentarlo
      if (sessionCookie && (reason !== 'error' || !sessionPayload)) {
        response.cookies.delete('afinapp_session');
      }
      return response;
    }

    // expiresAt es una copia de la membresia al momento del login: si la academia renovo despues,
    // solo D1 tiene la fecha vigente (se verifica abajo). Sin D1 (desarrollo local) se confia en el claim.
    const isTokenExpired =
      sessionPayload.expiresAt && Date.now() >= new Date(sessionPayload.expiresAt).getTime();
    if (isTokenExpired && !isD1Configured()) {
      const response = NextResponse.next();
      response.cookies.delete('afinapp_session');
      return response;
    }

    if (isD1Configured()) {
      try {
        const dbUser = await queryDbUserStatus(sessionPayload.userId);
        const expiryMs = dbUser?.expires_at ? new Date(dbUser.expires_at).getTime() : NaN;
        const activeInDb =
          Boolean(dbUser) &&
          dbUser!.status !== 'blocked' &&
          Number.isFinite(expiryMs) &&
          expiryMs > Date.now() &&
          isTokenVersionValid(sessionPayload, dbUser!);

        if (!activeInDb) {
          const response = NextResponse.next();
          response.cookies.delete('afinapp_session');
          return response;
        }
      } catch (err) {
        console.warn('[middleware] No se pudo verificar sesion en /login:', err);
        return NextResponse.next();
      }
    }

    return NextResponse.redirect(new URL('/', request.url));
  }

  // 5. Protected main app routes
  if (!sessionPayload || !sessionPayload.sub || typeof sessionPayload.userId !== 'string' || !sessionPayload.userId) {
    const response = NextResponse.redirect(new URL('/login', request.url));
    if (sessionCookie) {
      response.cookies.delete('afinapp_session');
    }
    return response;
  }

  // 6. Claim local de membresia: puede estar desactualizado si la academia renovo despues del login.
  //    Con D1 la fuente de verdad es la BD (paso 7); sin D1 (desarrollo local) se expulsa aqui.
  const membershipClaimExpired = Boolean(
    sessionPayload.expiresAt && Date.now() >= new Date(sessionPayload.expiresAt).getTime()
  );
  if (membershipClaimExpired && !isD1Configured()) {
    return clearCookieAndRedirect(request, '/login?reason=expired');
  }

  // 7. Verify live account status/revocation in D1 on page navigations (fail closed on D1 error).
  //    Tambien cuando el claim local dice expirado, para no expulsar a quien ya renovo.
  if (isD1Configured() && (request.method === 'GET' || membershipClaimExpired)) {
    try {
      const dbUser = await queryDbUserStatus(sessionPayload.userId);
      if (!dbUser || !isTokenVersionValid(sessionPayload, dbUser)) {
        return clearCookieAndRedirect(request, '/login?reason=ended');
      }
      if (dbUser.status === 'blocked') {
        return clearCookieAndRedirect(request, '/login?reason=blocked');
      }
      const expiryMs = dbUser.expires_at ? new Date(dbUser.expires_at).getTime() : NaN;
      if (!Number.isFinite(expiryMs) || expiryMs <= Date.now()) {
        return clearCookieAndRedirect(request, '/login?reason=expired');
      }
    } catch (err) {
      console.error('[middleware] Error al verificar estado en D1:', err);
      return NextResponse.redirect(new URL('/login?reason=error', request.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     */
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
};
