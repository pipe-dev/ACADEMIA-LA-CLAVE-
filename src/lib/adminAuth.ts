import { NextRequest } from 'next/server';
import { timingSafeEqualString } from './securityService';
import { getD1EnvVar } from './d1Binding';

export function getAdminSecret(): string {
  let secret = process.env.ADMIN_SECRET;

  if (!secret) {
    try {
      const sym = Symbol.for('__cloudflare-context__');
      const ctx = (globalThis as any)[sym];
      if (ctx?.env?.ADMIN_SECRET) {
        secret = ctx.env.ADMIN_SECRET;
      }
    } catch {}
  }

  if (!secret) {
    try {
      // @ts-ignore
      const { getCloudflareContext } = require('@opennextjs/cloudflare');
      const ctx = getCloudflareContext();
      if (ctx?.env?.ADMIN_SECRET) {
        secret = ctx.env.ADMIN_SECRET;
      }
    } catch {}
  }

  if (!secret) {
    const g = globalThis as any;
    if (g?.ADMIN_SECRET) {
      secret = g.ADMIN_SECRET;
    }
  }

  return (secret || '').trim();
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
    const token = authHeader.replace('Bearer ', '').trim();
    if (timingSafeEqualString(token, secret)) {
      return true;
    }
  }

  return false;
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

  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
}

/**
 * Decoupled local admin portals (e.g. iOS Documents by Readdle, Safari file://)
 * execute fetches with Origin "null" or non-HTTP local app schemes without cookies.
 */
function isLocalAdminViewerOrigin(origin: string): boolean {
  if (origin === 'null') {
    return true;
  }
  return /^[a-z][a-z0-9+.-]*:/i.test(origin) && !/^https?:/i.test(origin);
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
