import { NextRequest, NextResponse } from 'next/server';
import { resolveAuthenticatedSession } from '@/lib/authSession';

export async function GET(request: NextRequest) {
  try {
    const sessionCookie = request.cookies.get('afinapp_session')?.value;

    if (!sessionCookie) {
      return NextResponse.json({ authenticated: false, reason: 'no_session' }, { status: 401 });
    }

    const resolution = await resolveAuthenticatedSession(sessionCookie);

    if (!resolution.authenticated) {
      if (resolution.reason === 'blocked') {
        const res = NextResponse.json({
          authenticated: false,
          reason: 'blocked',
          message: 'Tu cuenta ha sido suspendida por la administracion.',
        }, { status: 403 });
        res.cookies.delete('afinapp_session');
        return res;
      }

      if (resolution.reason === 'expired') {
        const res = NextResponse.json({
          authenticated: false,
          reason: 'expired',
          message: 'Tu suscripcion ha finalizado. Renueva para continuar.',
        }, { status: 403 });
        res.cookies.delete('afinapp_session');
        return res;
      }

      const res = NextResponse.json(
        { authenticated: false, reason: resolution.reason },
        { status: 401 }
      );
      res.cookies.delete('afinapp_session');
      return res;
    }

    const { user, statusInfo } = resolution;

    return NextResponse.json({
      authenticated: true,
      serverTime: new Date().toISOString(),
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        expiresAt: user.expires_at,
        daysRemaining: statusInfo.daysRemaining,
        role: user.role,
      },
    }, {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      }
    });
  } catch (err: any) {
    console.error('Session check error:', err);
    return NextResponse.json(
      { authenticated: false, reason: 'error' },
      { status: 500 }
    );
  }
}
