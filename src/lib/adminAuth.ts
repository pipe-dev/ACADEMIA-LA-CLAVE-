import { NextRequest, NextResponse } from 'next/server';
import {
  checkRateLimitDistributed,
  getClientIp,
  timingSafeEqualString,
} from './securityService';
import { getD1EnvVar, isProductionRuntime } from './d1Binding';

const MIN_ADMIN_SECRET_LENGTH = 8;

const ALLOWED_LOCAL_VIEWER_SCHEMES = new Set([
  'file:',
  'documents:',
  'shareddocuments:',
  'content:',
  'capacitor:',
  'ionic:',
]);

export function getAdminSecret(): string {
  const secret = (getD1EnvVar('ADMIN_SECRET') || '').trim();
  if (secret.length < MIN_ADMIN_SECRET_LENGTH) {
    return '';
  }
  return secret;
}

export function verifyAdminRequest(request: NextRequest): boolean {
  const secret = getAdminSecret();
  if (!secret) {
    return false;
  }

  const headerKey = request.headers.get('x-admin-key');
  if (headerKey && timingSafeEqualString(headerKey.trim(), secret)) {
    return true;
  }

  const authHeader = request.headers.get('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (timingSafeEqualString(token, secret)) {
      return true;
    }
  }

  return false;
}

export interface AdminAuthOptions {
  scope?: string;
  maxRequests?: number;
  windowMs?: number;
}

/**
 * Enforces distributed rate limiting before constant-time secret verification and
 * applies a strict failed-attempt lockout to block brute-force guesses on ADMIN_SECRET.
 */
export async function requireAdminAuth(
  request: NextRequest,
  options: AdminAuthOptions = {}
): Promise<NextResponse | null> {
  const corsHeaders = getCorsHeaders(request);
  const scope = options.scope || 'general';
  const maxRequests = options.maxRequests ?? 60;
  const windowMs = options.windowMs ?? 60_000;
  const clientIp = getClientIp(request.headers);

  const generalLimit = await checkRateLimitDistributed(
    `admin_req_${scope}_${clientIp}`,
    maxRequests,
    windowMs
  );
  if (!generalLimit.allowed) {
    return NextResponse.json(
      { error: 'Demasiadas peticiones administrativas. Intenta mas tarde.' },
      {
        status: 429,
        headers: {
          ...corsHeaders,
          'Retry-After': String(Math.max(1, Math.ceil(generalLimit.resetMs / 1000))),
        },
      }
    );
  }

  const secret = getAdminSecret();
  if (!secret) {
    return NextResponse.json(
      { error: 'ADMIN_SECRET no esta configurado correctamente en el servidor.' },
      { status: 503, headers: corsHeaders }
    );
  }

  if (!verifyAdminRequest(request)) {
    const failLimit = await checkRateLimitDistributed(`admin_fail_${clientIp}`, 10, 300_000);
    if (!failLimit.allowed) {
      return NextResponse.json(
        { error: 'Demasiados intentos fallidos. Acceso temporalmente bloqueado.' },
        {
          status: 429,
          headers: {
            ...corsHeaders,
            'Retry-After': String(Math.max(1, Math.ceil(failLimit.resetMs / 1000))),
          },
        }
      );
    }

    return NextResponse.json(
      { error: 'No autorizado. Master Key invalida o faltante.' },
      { status: 401, headers: corsHeaders }
    );
  }

  return null;
}

function isAllowedCredentialedAdminOrigin(origin: string, request?: NextRequest | Request): boolean {
  try {
    if (request?.url) {
      const requestUrl = new URL(request.url);
      if (origin === requestUrl.origin) {
        return true;
      }
    }
  } catch {}

  const configuredOrigins = (getD1EnvVar('ADMIN_ALLOWED_ORIGINS') || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (configuredOrigins.includes(origin)) {
    return true;
  }

  if (!isProductionRuntime()) {
    return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
  }

  return false;
}

/**
 * Decoupled local admin portals (iOS Documents by Readdle, Safari file://)
 * execute fetches with Origin "null" or allowlisted viewer schemes without cookies.
 */
function isLocalAdminViewerOrigin(origin: string): boolean {
  if (origin === 'null') {
    return true;
  }
  const colonIdx = origin.indexOf(':');
  if (colonIdx <= 0) {
    return false;
  }
  const scheme = origin.slice(0, colonIdx + 1).toLowerCase();
  return ALLOWED_LOCAL_VIEWER_SCHEMES.has(scheme);
}

export function getCorsHeaders(request?: NextRequest | Request): Record<string, string> {
  const requestOrigin = request?.headers.get('origin')?.trim();
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-admin-key',
    Vary: 'Origin',
  };

  if (requestOrigin && isAllowedCredentialedAdminOrigin(requestOrigin, request)) {
    headers['Access-Control-Allow-Origin'] = requestOrigin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  } else if (requestOrigin && isLocalAdminViewerOrigin(requestOrigin)) {
    headers['Access-Control-Allow-Origin'] = '*';
  }

  return headers;
}
