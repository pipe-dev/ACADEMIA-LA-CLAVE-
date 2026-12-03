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
    const corsHeaders = getCorsHeaders(request);
    const rateLimit = await checkRateLimitDistributed(`admin_verify_${clientIp}`, 10, 60000);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Demasiados intentos fallidos. Acceso temporalmente bloqueado.' },
        { status: 429, headers: corsHeaders }
      );
    }

    const body = await request.json().catch(() => null);
    const rawKey =
      body && typeof body === 'object' && typeof body.adminKey === 'string'
        ? body.adminKey
        : request.headers.get('x-admin-key');
    const secret = getAdminSecret();

    if (!secret) {
      return NextResponse.json(
        { error: 'Configuracion de administrador no disponible en el servidor.' },
        { status: 503, headers: corsHeaders }
      );
    }

    if (typeof rawKey !== 'string' || !rawKey.trim() || !timingSafeEqualString(rawKey.trim(), secret)) {
      const failLimit = await checkRateLimitDistributed(`admin_fail_${clientIp}`, 10, 300000);
      if (!failLimit.allowed) {
        return NextResponse.json(
          { error: 'Demasiados intentos fallidos. Acceso temporalmente bloqueado.' },
          { status: 429, headers: corsHeaders }
        );
      }
      return NextResponse.json(
        { error: 'Clave maestra de administrador invalida.' },
        { status: 401, headers: corsHeaders }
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
    console.error('[admin/verify] Error:', err);
    return NextResponse.json(
      { error: 'Error en validacion de administrador.' },
      { status: 500, headers: getCorsHeaders(request) }
    );
  }
}
