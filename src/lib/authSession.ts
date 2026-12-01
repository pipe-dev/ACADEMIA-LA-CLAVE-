import { verifyJwt, getJwtSecret } from './jwt';
import { userDb, computeUserEffectiveStatus } from './userDb';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: 'student' | 'admin';
}

function extractSessionCookie(request: Request): string | undefined {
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
 * Verifies the active `afinapp_session` JWT cookie and confirms in DB that the
 * account still exists and is neither blocked nor expired.
 */
export async function getAuthUser(request: Request): Promise<AuthenticatedUser | null> {
  const cookie = extractSessionCookie(request);
  if (!cookie) return null;

  const secret = getJwtSecret();
  const payload = await verifyJwt(cookie, secret);
  if (!payload || !payload.sub) return null;

  const user =
    (typeof payload.userId === 'string' && payload.userId
      ? await userDb.getUserById(payload.userId)
      : null) || (await userDb.getUserByEmail(payload.sub));

  if (!user) return null;

  const statusInfo = computeUserEffectiveStatus(user);
  if (statusInfo.isBlocked || statusInfo.isExpired) {
    return null;
  }

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
}
