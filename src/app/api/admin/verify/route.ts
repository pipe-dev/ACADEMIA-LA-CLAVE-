import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimitDistributed, getClientIp, timingSafeEqualString } from '@/lib/securityService';
import { getCorsHeaders, getAdminSecret } from '@/lib/adminAuth';

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function POST(request: NextRequest) {
  try {
    const clientIp = getClientIp(request.headers);
    const rateLimit = await checkRateLimitDistributed(`admin_verify_${clientIp}`, 10, 60000);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Demasiados intentos fallidos. Acceso temporalmente bloqueado.' },
        { status: 429, headers: getCorsHeaders(request) }
      );
    }

    const body = await request.json().catch(() => ({}));
    const key = body.adminKey || request.headers.get('x-admin-key');
    const secret = getAdminSecret();

    if (!secret) {
      return NextResponse.json(
        { error: 'ADMIN_SECRET no esta configurado en las variables de entorno del servidor.' },
        { status: 500, headers: getCorsHeaders(request) }
      );
    }

    if (!key || !timingSafeEqualString(key.trim(), secret)) {
      return NextResponse.json(
        { error: 'Clave maestra de administrador invalida.' },
        { status: 401, headers: getCorsHeaders(request) }
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: 'Acceso de administrador autorizado.',
      },
      { headers: getCorsHeaders(request) }
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Error en validacion de administrador.' },
      { status: 500, headers: getCorsHeaders(request) }
    );
  }
}
