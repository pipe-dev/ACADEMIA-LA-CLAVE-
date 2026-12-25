import { NextResponse } from 'next/server';
import { execFile } from 'child_process';
import { getAuthUser } from '@/lib/authSession';
import { getD1EnvVar, isProductionRuntime } from '@/lib/d1Binding';
import { checkRateLimit, checkRateLimitDistributed } from '@/lib/securityService';
import { signYtAudioToken, verifyYtAudioToken } from '@/lib/ytAudioToken';

function isSafePublicHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return false;
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === '::1' ||
      host.startsWith('fe80:') ||
      host.startsWith('fc') ||
      host.startsWith('fd')
    ) {
      return false;
    }
    const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (ipv4Match) {
      const a = Number(ipv4Match[1]);
      const b = Number(ipv4Match[2]);
      if (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 100 && b >= 64 && b <= 127)
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchAudioWithSafeRedirects(
  startUrl: string,
  headers: Record<string, string>,
  maxRedirects = 5
): Promise<Response | null> {
  let currentUrl = startUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isSafePublicHttpsUrl(currentUrl)) {
      return null;
    }
    const res = await fetch(currentUrl, {
      headers,
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!location) return null;
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    return res;
  }
  return null;
}

function isAllowedAudioMime(rawContentType: string | null): boolean {
  if (!rawContentType) return false;
  const mime = rawContentType.split(';')[0].trim().toLowerCase();
  return (
    mime.startsWith('audio/') ||
    mime === 'video/mp4' ||
    mime === 'application/octet-stream'
  );
}

// Caché en memoria acotada para enlaces de streaming directos (evita re-extracción en seek o replay)
interface CachedAudio {
  url: string;
  userAgent: string;
  clientName?: string;
  expire: number;
}
const MAX_AUDIO_CACHE_SIZE = 150;
const audioUrlCache = new Map<string, CachedAudio>();

function setCachedAudio(videoId: string, entry: CachedAudio): void {
  const now = Date.now();
  for (const [k, v] of audioUrlCache) {
    if (v.expire <= now) {
      audioUrlCache.delete(k);
    }
  }
  while (audioUrlCache.size >= MAX_AUDIO_CACHE_SIZE) {
    const oldestKey = audioUrlCache.keys().next().value;
    if (!oldestKey) break;
    audioUrlCache.delete(oldestKey);
  }
  audioUrlCache.set(videoId, entry);
}

const INNERTUBE_CLIENTS: Array<{
  clientName: string;
  clientVersion: string;
  deviceMake?: string;
  deviceModel?: string;
  userAgent: string;
  osName?: string;
  osVersion?: string;
  androidSdkVersion?: number;
  clientNumber: string;
}> = [
  {
    clientName: 'VISIONOS',
    clientVersion: '1.02',
    deviceMake: 'Apple',
    deviceModel: 'RealityDevice17,1',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
    osName: 'visionOS',
    osVersion: '26.5.23O471',
    clientNumber: '101'
  },
  {
    clientName: 'IOS',
    clientVersion: '20.10.4',
    deviceMake: 'Apple',
    deviceModel: 'iPhone16,2',
    userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
    osName: 'iPhone',
    osVersion: '18.3.2.22D82',
    clientNumber: '5'
  },
  {
    clientName: 'ANDROID',
    clientVersion: '20.10.38',
    userAgent: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
    osName: 'Android',
    osVersion: '14',
    androidSdkVersion: 34,
    clientNumber: '3'
  },
  {
    clientName: 'ANDROID_VR',
    clientVersion: '1.60.19',
    deviceMake: 'Oculus',
    deviceModel: 'Quest 3',
    userAgent: 'Mozilla/5.0 (Linux; Android 12; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
    osName: 'Android',
    osVersion: '12',
    clientNumber: '28'
  }
];

/**
 * Extractor nativo en JavaScript / Web Standards compatible con Cloudflare Workers, Edge y Node.js.
 * Utiliza clientes de YouTube Innertube para obtener URLs directas de audio sin cifrado JS.
 */
async function extractAudioUrlPureJs(
  videoId: string,
  skipClients?: Set<string>
): Promise<{ url: string; userAgent: string; clientName: string } | null> {
  try {
    let visitorId = '';
    let sts = 20767;
    try {
      const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&bpctr=9999999999&has_verified=1`;
      const watchRes = await fetch(watchUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
        },
        signal: AbortSignal.timeout(6000)
      });

      if (watchRes.ok) {
        const html = await watchRes.text();
        const visitorHeader = watchRes.headers.get('x-goog-visitor-id');
        const visitorMatch = html.match(/"VISITOR_DATA":\s*"([^"]+)"/) || html.match(/visitorData["']?\s*:\s*["']([^"']+)["']/);
        visitorId = visitorHeader || (visitorMatch ? visitorMatch[1] : '');

        const stsMatch = html.match(/"signatureTimestamp":\s*(\d+)/);
        if (stsMatch) {
          sts = parseInt(stsMatch[1], 10);
        }
      }
    } catch {
      // Continuar con valores por defecto para clientes moviles aunque /watch falle en edge
    }

    for (const client of INNERTUBE_CLIENTS) {
      if (skipClients?.has(client.clientName)) continue;
      try {
        const playerPayload = {
          context: {
            client: {
              clientName: client.clientName,
              clientVersion: client.clientVersion,
              ...(client.deviceMake ? { deviceMake: client.deviceMake } : {}),
              ...(client.deviceModel ? { deviceModel: client.deviceModel } : {}),
              userAgent: client.userAgent,
              ...(client.osName ? { osName: client.osName } : {}),
              ...(client.osVersion ? { osVersion: client.osVersion } : {}),
              ...(client.androidSdkVersion ? { androidSdkVersion: client.androidSdkVersion } : {}),
              hl: 'en',
              timeZone: 'UTC',
              utcOffsetMinutes: 0
            }
          },
          videoId,
          playbackContext: {
            contentPlaybackContext: {
              html5Preference: 'HTML5_PREF_WANTS',
              signatureTimestamp: sts
            }
          },
          contentCheckOk: true,
          racyCheckOk: true
        };

        const headers: Record<string, string> = {
          'User-Agent': client.userAgent,
          'Content-Type': 'application/json',
          'X-YouTube-Client-Name': client.clientNumber,
          'X-YouTube-Client-Version': client.clientVersion,
          'Origin': 'https://www.youtube.com'
        };
        if (visitorId) {
          headers['X-Goog-Visitor-Id'] = visitorId;
        }

        const playerRes = await fetch('https://www.youtube.com/youtubei/v1/player', {
          method: 'POST',
          headers,
          body: JSON.stringify(playerPayload),
          signal: AbortSignal.timeout(10000)
        });

        if (!playerRes.ok) continue;
        const data = await playerRes.json();

        const formats = data.streamingData?.adaptiveFormats || [];
        const audioFormats = formats.filter((f: any) => f.mimeType?.includes('audio') && f.url);

        if (!audioFormats || audioFormats.length === 0) continue;

        // Priorizar itag 140 (audio/mp4 - 128kbps AAC) para compatibilidad total con Safari/iOS y Chrome/Android
        audioFormats.sort((a: any, b: any) => {
          if (a.itag === 140) return -1;
          if (b.itag === 140) return 1;
          return (b.bitrate || 0) - (a.bitrate || 0);
        });

        return {
          url: audioFormats[0].url,
          userAgent: client.userAgent,
          clientName: client.clientName
        };
      } catch {
        // Probar siguiente cliente
      }
    }

    return null;
  } catch (err) {
    console.warn('[yt-audio] Error en extractor pure JS:', err);
    return null;
  }
}

async function getAudioUrl(
  videoId: string,
  forceRefresh = false,
  skipClients?: Set<string>
): Promise<{ url: string; userAgent: string; clientName?: string }> {
  if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    throw new Error('Formato de videoId no valido.');
  }
  if (!forceRefresh) {
    const cached = audioUrlCache.get(videoId);
    if (cached && cached.expire > Date.now()) {
      return cached;
    }
  }

  // 1. Extractor nativo en JavaScript (funciona en Cloudflare Workers y Edge sin requerir Python)
  const pureJsResult = await extractAudioUrlPureJs(videoId, skipClients);
  if (pureJsResult) {
    const entry: CachedAudio = {
      url: pureJsResult.url,
      userAgent: pureJsResult.userAgent,
      clientName: pureJsResult.clientName,
      expire: Date.now() + 2 * 3600 * 1000
    };
    setCachedAudio(videoId, entry);
    return entry;
  }

  // 2. Soporte para microservicio / proxy extractor externo solo via variable privada de servidor
  const proxyBase = getD1EnvVar('YT_AUDIO_PROXY_URL') || (typeof process !== 'undefined' && process.env ? process.env.YT_AUDIO_PROXY_URL : undefined);
  if (proxyBase) {
    try {
      const res = await fetch(`${proxyBase.replace(/\/$/, '')}/api/yt-audio-url?videoId=${encodeURIComponent(videoId)}`);
      if (res.ok) {
        const data = await res.json();
        if (data.url) {
          const entry: CachedAudio = {
            url: data.url,
            userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
            expire: Date.now() + 2 * 3600 * 1000
          };
          setCachedAudio(videoId, entry);
          return entry;
        }
      }
    } catch {}
  }

  // 3. Respaldo local con yt-dlp solo fuera de runtime de produccion / Cloudflare Workers
  if (!isProductionRuntime() && typeof execFile === 'function') {
    return new Promise((resolve, reject) => {
      const pythonExe = process.env.PYTHON_PATH || 'python';

      const args = [
        '-m', 'yt_dlp',
        '-g',
        '-f', '140/ba[ext=m4a]/ba[acodec^=mp4a]/ba/b',
        '--no-warnings',
        `https://www.youtube.com/watch?v=${videoId}`
      ];

      execFile(/*turbopackIgnore: true*/ pythonExe, args, { timeout: 25000 }, (error, stdout) => {
        if (error) {
          return reject(error);
        }
        const lines = (stdout || '').trim().split('\n');
        const url = lines[lines.length - 1]?.trim();
        if (!url || !url.startsWith('http')) {
          return reject(new Error('No valid direct audio URL extracted'));
        }
        const entry: CachedAudio = {
          url,
          userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          expire: Date.now() + 2 * 3600 * 1000
        };
        setCachedAudio(videoId, entry);
        resolve(entry);
      });
    });
  }

  throw new Error('No se pudo extraer la pista de audio de la canción.');
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

export async function HEAD(req: Request) {
  return GET(req);
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const mode = searchParams.get('mode');
    const videoId = searchParams.get('videoId');
    const streamToken = searchParams.get('st');

    if (mode === 'token') {
      const authUser = await getAuthUser(req);
      if (!authUser) {
        return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
      }
      const rate = await checkRateLimitDistributed(`yt_audio_tok_${authUser.id}`, 60, 60000);
      if (!rate.allowed) {
        return NextResponse.json({ error: 'Demasiadas solicitudes de audio.' }, { status: 429 });
      }
      if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
        return NextResponse.json(
          { error: "Parametro videoId invalido o ausente. Se requieren 11 caracteres alfanumericos." },
          { status: 400 }
        );
      }
      const token = await signYtAudioToken(authUser.id, videoId);
      return NextResponse.json(
        { token },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    let authUserId: string | null = null;
    const authUser = await getAuthUser(req);
    if (authUser) {
      authUserId = authUser.id;
    } else if (streamToken && videoId) {
      const verified = await verifyYtAudioToken(streamToken, videoId);
      if (verified) {
        authUserId = verified.userId;
      }
    }

    if (!authUserId) {
      return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
    }

    if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      return NextResponse.json(
        { error: "Parametro videoId invalido o ausente. Se requieren 11 caracteres alfanumericos." },
        { status: 400 }
      );
    }

    const streamRate = checkRateLimit(`yt_audio_stream_${authUserId}`, 180, 60000);
    if (!streamRate.allowed) {
      return NextResponse.json({ error: 'Demasiadas solicitudes de audio.' }, { status: 429 });
    }

    if (!audioUrlCache.has(videoId)) {
      const extractRate = await checkRateLimitDistributed(`yt_audio_${authUserId}`, 60, 60000);
      if (!extractRate.allowed) {
        return NextResponse.json({ error: 'Demasiadas solicitudes de audio.' }, { status: 429 });
      }
    }

    let audioInfo: { url: string; userAgent: string; clientName?: string };
    try {
      audioInfo = await getAudioUrl(videoId);
    } catch {
      return NextResponse.json(
        { error: "Extraction unavailable", fallback: true },
        { status: 503 }
      );
    }

    const rangeHeader = req.headers.get('range');
    const fetchHeaders: Record<string, string> = {
      'User-Agent': audioInfo.userAgent || 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
    };
    if (rangeHeader) {
      fetchHeaders['Range'] = rangeHeader;
    }

    let upstreamRes = await fetchAudioWithSafeRedirects(audioInfo.url, fetchHeaders);

    if (!upstreamRes || upstreamRes.status === 403) {
      audioUrlCache.delete(videoId);
      try {
        const skip = audioInfo.clientName ? new Set([audioInfo.clientName]) : undefined;
        const refreshed = await getAudioUrl(videoId, true, skip);
        const retryHeaders: Record<string, string> = {
          'User-Agent': refreshed.userAgent || fetchHeaders['User-Agent']
        };
        if (rangeHeader) retryHeaders['Range'] = rangeHeader;
        const retryRes = await fetchAudioWithSafeRedirects(refreshed.url, retryHeaders);
        if (retryRes && retryRes.ok) {
          upstreamRes = retryRes;
        }
      } catch {}
    }

    if (!upstreamRes || !upstreamRes.ok) {
      // Un enlace que falla no debe quedar 2 h en caché; 416 es un rango inválido, no un enlace roto
      if (upstreamRes?.status !== 416) audioUrlCache.delete(videoId);
      await upstreamRes?.body?.cancel().catch(() => {});
      return NextResponse.json(
        { error: 'Fuente de audio no disponible.', fallback: true },
        { status: 502, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const ct = upstreamRes.headers.get('content-type');
    if (!isAllowedAudioMime(ct)) {
      audioUrlCache.delete(videoId);
      await upstreamRes.body?.cancel().catch(() => {});
      return NextResponse.json(
        { error: 'Tipo de contenido multimedia no permitido.', fallback: true },
        { status: 502, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const responseHeaders = new Headers();
    responseHeaders.set('Accept-Ranges', 'bytes');
    responseHeaders.set('Cache-Control', 'private, no-store');
    responseHeaders.set('Vary', 'Cookie');
    responseHeaders.set('Content-Type', ct!.split(';')[0].trim().toLowerCase());

    const cl = upstreamRes.headers.get('content-length');
    if (cl) responseHeaders.set('Content-Length', cl);

    const cr = upstreamRes.headers.get('content-range');
    if (cr) responseHeaders.set('Content-Range', cr);

    if (req.method === 'HEAD') {
      await upstreamRes.body?.cancel().catch(() => {});
      return new NextResponse(null, {
        status: upstreamRes.status,
        headers: responseHeaders
      });
    }

    return new NextResponse(upstreamRes.body, {
      status: upstreamRes.status,
      headers: responseHeaders
    });
  } catch (error) {
    console.error("Error in /api/yt-audio:", error);
    return NextResponse.json(
      { error: "Error al transmitir el audio." },
      { status: 500 }
    );
  }
}
