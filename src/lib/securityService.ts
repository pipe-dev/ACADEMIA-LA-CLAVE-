// S.H.I.E.L.D. Security Hardening Service: Input Sanitization and Rate Limiting
import crypto from 'crypto';
import { executeD1Query, isD1Configured } from './d1Binding';

export function timingSafeEqualString(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const hmacKey = crypto.randomBytes(32);
  const digestA = crypto.createHmac('sha256', hmacKey).update(a, 'utf8').digest();
  const digestB = crypto.createHmac('sha256', hmacKey).update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function sanitizeString(input: unknown, maxLength = 500): string {
  if (typeof input !== 'string') return '';
  // Strip tags, dangling angle brackets, and ASCII control chars (preserving newlines/tabs) without HTML-entity mangling
  const clean = input
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .trim();
  return clean.length > maxLength ? clean.slice(0, maxLength) : clean;
}

export function sanitizeEmail(email: unknown): string {
  if (typeof email !== 'string') return '';
  return email
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._%+@-]/g, '')
    .slice(0, 150);
}

export function sanitizeAccessKey(key: unknown): string {
  if (typeof key !== 'string') return '';
  return key
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 50);
}

interface RateLimitRecord {
  timestamps: number[];
}

const rateLimitStore = new Map<string, RateLimitRecord>();

// Clean up stale entries every 5 minutes to prevent memory leaks
if (typeof setInterval !== 'undefined') {
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, record] of rateLimitStore.entries()) {
      record.timestamps = record.timestamps.filter((t) => now - t < 600000);
      if (record.timestamps.length === 0) {
        rateLimitStore.delete(key);
      }
    }
  }, 300000);
  if (timer && typeof timer.unref === 'function') {
    timer.unref();
  }
}

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs = 60000
): { allowed: boolean; remaining: number; resetMs: number } {
  const now = Date.now();
  let record = rateLimitStore.get(key);

  if (!record) {
    record = { timestamps: [] };
    rateLimitStore.set(key, record);
  }

  // Filter timestamps within window
  record.timestamps = record.timestamps.filter((t) => now - t < windowMs);

  if (record.timestamps.length >= maxRequests) {
    const oldestTimestamp = record.timestamps[0];
    const resetMs = windowMs - (now - oldestTimestamp);
    return {
      allowed: false,
      remaining: 0,
      resetMs: Math.max(0, resetMs),
    };
  }

  record.timestamps.push(now);
  return {
    allowed: true,
    remaining: maxRequests - record.timestamps.length,
    resetMs: windowMs,
  };
}

let rateLimitSchemaPromise: Promise<void> | null = null;

async function ensureRateLimitSchema(): Promise<void> {
  if (!rateLimitSchemaPromise) {
    rateLimitSchemaPromise = executeD1Query(
      `CREATE TABLE IF NOT EXISTS rate_limits (
        rate_key TEXT PRIMARY KEY,
        window_start INTEGER NOT NULL,
        count INTEGER NOT NULL DEFAULT 1,
        expires_at INTEGER NOT NULL
      )`
    )
      .then(() => undefined)
      .catch((err) => {
        rateLimitSchemaPromise = null;
        throw err;
      });
  }
  return rateLimitSchemaPromise;
}

const RATE_LIMIT_CLEANUP_CHANCE = 0.01;

// Cada IP y usuario crea una fila que nadie borraba: una de cada ~100 peticiones retira las vencidas
async function cleanupExpiredRateLimits(now: number): Promise<void> {
  if (Math.random() >= RATE_LIMIT_CLEANUP_CHANCE) return;
  try {
    await executeD1Query(
      'DELETE FROM rate_limits WHERE rate_key IN (SELECT rate_key FROM rate_limits WHERE expires_at <= ? LIMIT 1000)',
      [now]
    );
  } catch (err) {
    console.warn('[rateLimit] No se pudieron limpiar filas vencidas:', err);
  }
}

export async function checkRateLimitDistributed(
  key: string,
  maxRequests: number,
  windowMs = 60000
): Promise<{ allowed: boolean; remaining: number; resetMs: number }> {
  // L1 rápido por isolate: bloquea abuso inmediato sin consumir consultas D1 extra
  const localCheck = checkRateLimit(key, maxRequests, windowMs);
  if (!localCheck.allowed) {
    return localCheck;
  }

  if (!isD1Configured()) {
    return localCheck;
  }

  try {
    await ensureRateLimitSchema();
    const now = Date.now();
    const nextExpiry = now + windowMs;
    const rows = await executeD1Query(
      `INSERT INTO rate_limits (rate_key, window_start, count, expires_at)
       VALUES (?, ?, 1, ?)
       ON CONFLICT(rate_key) DO UPDATE SET
         count = CASE WHEN rate_limits.expires_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
         window_start = CASE WHEN rate_limits.expires_at <= ? THEN ? ELSE rate_limits.window_start END,
         expires_at = CASE WHEN rate_limits.expires_at <= ? THEN ? ELSE rate_limits.expires_at END
       RETURNING count, expires_at`,
      [key, now, nextExpiry, now, now, now, now, nextExpiry]
    );

    await cleanupExpiredRateLimits(now);

    const row = rows[0] as { count?: number; expires_at?: number } | undefined;
    if (row && typeof row.count === 'number' && typeof row.expires_at === 'number') {
      const resetMs = Math.max(0, row.expires_at - now);
      if (row.count > maxRequests) {
        return {
          allowed: false,
          remaining: 0,
          resetMs,
        };
      }
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - row.count),
        resetMs,
      };
    }
  } catch (err) {
    console.warn('[rateLimit] Fallback a memoria local:', err);
  }

  return localCheck;
}

export function getClientIp(headers: Headers): string {
  const cfIp = headers.get('cf-connecting-ip')?.trim().toLowerCase();
  if (cfIp) return cfIp;

  const trueClientIp = headers.get('true-client-ip')?.trim().toLowerCase();
  if (trueClientIp) return trueClientIp;

  const realIp = headers.get('x-real-ip')?.trim().toLowerCase();
  if (realIp) return realIp;

  const xForwardedFor = headers.get('x-forwarded-for');
  if (xForwardedFor) {
    return xForwardedFor.split(',')[0].trim().toLowerCase() || '127.0.0.1';
  }
  return '127.0.0.1';
}
