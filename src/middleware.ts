import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { verifyJwt, getJwtSecret } from './lib/jwt';
import { executeD1Query, isD1Configured } from './lib/d1Binding';

const PUBLIC_STATIC_ASSET_REGEX = /\.(?:svg|png|jpg|jpeg|gif|webp|ico|mp3|wav|ogg|m4a|mp4|css|js|mjs|woff2?|ttf|eot|webmanifest)$/i;

const PROTECTED_API_PREFIXES = [
  '/api/user/',
  '/api/friends/',
  '/api/duel/',
  '/api/yt-audio',
];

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
    if (isProtectedUserApi(pathname) && (!sessionPayload || !sessionPayload.userId)) {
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

  // 4. Login page handling
  if (pathname.startsWith('/login')) {
    if (sessionPayload && sessionPayload.sub) {
      const isExpired = sessionPayload.expiresAt && Date.now() >= new Date(sessionPayload.expiresAt).getTime();
      if (isExpired) {
        const response = NextResponse.next();
        response.cookies.delete('afinapp_session');
        return response;
      }
      return NextResponse.redirect(new URL('/', request.url));
    }
    return NextResponse.next();
  }

  // 5. Protected main app routes
  if (!sessionPayload || !sessionPayload.sub) {
    const response = NextResponse.redirect(new URL('/login', request.url));
    if (sessionCookie) {
      response.cookies.delete('afinapp_session');
    }
    return response;
  }

  // 6. Evict expired tokens locally first
  if (sessionPayload.expiresAt && Date.now() >= new Date(sessionPayload.expiresAt).getTime()) {
    return clearCookieAndRedirect(request, '/login?reason=expired');
  }

  // 7. Verify live account status/revocation in D1 on page navigations
  if (sessionPayload.userId && isD1Configured() && request.method === 'GET') {
    try {
      const rows = await executeD1Query(
        'SELECT status, expires_at FROM users WHERE id = ? LIMIT 1',
        [sessionPayload.userId]
      );
      const dbUser = rows[0] as { status?: string; expires_at?: string } | undefined;
      if (!dbUser) {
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
      console.warn('[middleware] No se pudo verificar estado en D1:', err);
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
