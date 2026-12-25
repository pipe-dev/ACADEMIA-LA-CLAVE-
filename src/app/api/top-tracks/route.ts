import { NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/authSession';
import { DEFAULT_SECULAR_TRACKS, DEFAULT_CHRISTIAN_TRACKS, RECOMMENDED_TRACKS } from '@/components/practica/practicaCatalogData';
import { checkRateLimitDistributed } from '@/lib/securityService';
import { CatalogTrack } from '@/components/practica/practicaTypes';
import { TopTracksResponse, parseAppleRssFeed } from '@/lib/fetch-top-tracks';

export type { CatalogTrack, TopTracksResponse };

// Caché en memoria para respuesta instantánea (TTL: 1 hora)
let cachedBundle: TopTracksResponse | null = null;
let lastCacheTime = 0;
const CACHE_TTL_MS = 60 * 60 * 1000;

const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store',
};

function getFallbackBundle(): TopTracksResponse {
  const secular100 = [...DEFAULT_SECULAR_TRACKS];
  const christian100 = [...DEFAULT_CHRISTIAN_TRACKS];
  const top100 = [...RECOMMENDED_TRACKS];
  const allTracks = [...secular100, ...christian100];
  return { top100, secular100, christian100, allTracks };
}

function selectGenrePayload(bundle: TopTracksResponse, genreParam: string) {
  if (genreParam === 'christian' || genreParam === 'cristiana' || genreParam === '22') {
    return bundle.christian100;
  }
  if (genreParam === 'secular' || genreParam === 'del_momento') {
    return bundle.secular100;
  }
  return bundle;
}

function fetchSafeJson(url: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  return fetch(url, {
    headers: {
      'Accept': 'application/json, text/javascript, */*',
      'User-Agent': 'AfinApp-Music/1.0',
    },
    signal: controller.signal,
  })
    .then(r => (r.ok ? r.json() : null))
    .catch(err => {
      console.warn(`[top-tracks] Failed fetch ${url}:`, err);
      return null;
    })
    .finally(() => clearTimeout(timer));
}

export async function GET(req: Request) {
  const authUser = await getAuthUser(req);
  if (!authUser) {
    return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
  }

  const rate = await checkRateLimitDistributed(`top_tracks_${authUser.id}`, 60, 60000);
  if (!rate.allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }

  const now = Date.now();
  const { searchParams } = new URL(req.url);
  const genreParam = (searchParams.get('genre') || searchParams.get('category') || '').toLowerCase();

  // Si la caché está vigente y contiene canciones, responder de inmediato
  if (cachedBundle && cachedBundle.top100.length >= 100 && now - lastCacheTime < CACHE_TTL_MS) {
    return NextResponse.json(selectGenrePayload(cachedBundle, genreParam), { headers: PRIVATE_HEADERS });
  }

  try {
    const [secularRes, usLatinRes, christianRes] = await Promise.all([
      fetchSafeJson('https://itunes.apple.com/mx/rss/topsongs/limit=100/json'),
      fetchSafeJson('https://itunes.apple.com/us/rss/topsongs/limit=50/genre=1119/json'),
      fetchSafeJson('https://itunes.apple.com/mx/rss/topsongs/limit=100/genre=22/json'),
    ]);

    const bundle = parseAppleRssFeed(secularRes, usLatinRes, christianRes);
    const hasLiveSecular =
      (secularRes?.feed?.entry?.length || 0) > 0 || (usLatinRes?.feed?.entry?.length || 0) > 0;

    if (hasLiveSecular && bundle.top100.length > 0) {
      cachedBundle = bundle;
      lastCacheTime = now;
    }

    return NextResponse.json(selectGenrePayload(bundle, genreParam), { headers: PRIVATE_HEADERS });
  } catch (err: any) {
    console.error('Error fetching catalog bundle, returning fallback:', err);
    const fallback = getFallbackBundle();
    if (cachedBundle && cachedBundle.top100.length > 0) {
      return NextResponse.json(selectGenrePayload(cachedBundle, genreParam), { headers: PRIVATE_HEADERS });
    }
    return NextResponse.json(selectGenrePayload(fallback, genreParam), { headers: PRIVATE_HEADERS });
  }
}
