import { signJwt, verifyJwt, getJwtSecret } from './jwt';

const VALID_YT_VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/;

/**
 * Emite un token JWT de corta duracion (15 min) acotado estrictamente a un unico `videoId`
 * y usuario para transmitir audio desde `/api/yt-audio` incluso en reproductores nativos
 * (ej. AppleCoreMedia en iOS PWA) donde las cookies HttpOnly no siempre viajan en Range requests.
 */
export async function signYtAudioToken(
  userId: string,
  videoId: string,
  ttlSeconds = 900
): Promise<string | undefined> {
  if (!userId || !VALID_YT_VIDEO_ID.test(videoId)) {
    return undefined;
  }
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  return signJwt(
    {
      purpose: 'yt_audio',
      userId,
      vid: videoId,
      exp,
    },
    getJwtSecret()
  );
}

/**
 * Verifica que el token firmado corresponda a `/api/yt-audio` y al `videoId` exacto solicitado.
 */
export async function verifyYtAudioToken(
  token: string | null | undefined,
  expectedVideoId: string | null | undefined
): Promise<{ userId: string } | null> {
  if (!token || !expectedVideoId || !VALID_YT_VIDEO_ID.test(expectedVideoId)) {
    return null;
  }
  try {
    const payload = await verifyJwt(token, getJwtSecret());
    if (
      !payload ||
      payload.purpose !== 'yt_audio' ||
      typeof payload.userId !== 'string' ||
      !payload.userId ||
      payload.vid !== expectedVideoId
    ) {
      return null;
    }
    return { userId: payload.userId };
  } catch {
    return null;
  }
}
