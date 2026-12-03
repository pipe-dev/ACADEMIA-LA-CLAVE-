import { verifyJwt, getJwtSecret } from './jwt';
import { userDb, computeUserEffectiveStatus, UserRecord } from './userDb';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: 'student' | 'admin';
}

export type SessionResolution =
  | {
      authenticated: true;
      user: UserRecord;
      statusInfo: ReturnType<typeof computeUserEffectiveStatus>;
    }
  | {
      authenticated: false;
      reason: 'invalid_token' | 'user_not_found' | 'blocked' | 'expired';
    };

export function extractSessionCookie(request: Request): string | undefined {
  const nextReq = request as { cookies?: { get?: (name: string) => { value?: string } | undefined } };
  const fromNextCookies = nextReq.cookies?.get?.('afinapp_session')?.value;
  if (fromNextCookies) return fromNextCookies;

  const cookieHeader = request.headers.get('cookie');
  if (!cookieHeader) return undefined;

  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex === -1) continue;
    const key = part.slice(0, eqIndex).trim();
    if (key === 'afinapp_session') {
      try {
        return decodeURIComponent(part.slice(eqIndex + 1).trim());
      } catch {
        return part.slice(eqIndex + 1).trim();
      }
    }
  }
  return undefined;
}

/**
 * Validates a raw JWT string strictly against the bound `userId`, DB account state,
 * expiration timestamp, and `token_version` revocation counter.
 */
export async function resolveAuthenticatedSession(token: string): Promise<SessionResolution> {
  const secret = getJwtSecret();
  const payload = await verifyJwt(token, secret);
  if (
    !payload ||
    typeof payload.sub !== 'string' ||
    !payload.sub ||
    typeof payload.userId !== 'string' ||
    !payload.userId
  ) {
    return { authenticated: false, reason: 'invalid_token' };
  }

  const user = await userDb.getUserById(payload.userId);
  if (!user) {
    return { authenticated: false, reason: 'user_not_found' };
  }

  const currentVersion = typeof user.token_version === 'number' ? user.token_version : 1;
  if (typeof payload.tv === 'number' && payload.tv !== currentVersion) {
    return { authenticated: false, reason: 'invalid_token' };
  }
  if (payload.tv === undefined && currentVersion > 1) {
    return { authenticated: false, reason: 'invalid_token' };
  }

  const statusInfo = computeUserEffectiveStatus(user);
  if (statusInfo.isBlocked) {
    return { authenticated: false, reason: 'blocked' };
  }
  if (statusInfo.isExpired) {
    return { authenticated: false, reason: 'expired' };
  }

  return { authenticated: true, user, statusInfo };
}

/**
 * Verifies the active `afinapp_session` JWT cookie and confirms in DB that the
 * account still exists, has a matching `token_version`, and is neither blocked nor expired.
 */
export async function getAuthUser(request: Request): Promise<AuthenticatedUser | null> {
  const cookie = extractSessionCookie(request);
  if (!cookie) return null;

  const resolution = await resolveAuthenticatedSession(cookie);
  if (!resolution.authenticated) {
    return null;
  }

  return {
    id: resolution.user.id,
    email: resolution.user.email,
    name: resolution.user.name,
    role: resolution.user.role,
  };
}
