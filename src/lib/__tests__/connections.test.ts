import assert from 'node:assert/strict';
import * as React from 'react';
import { NextRequest } from 'next/server';
import { installMemoryD1 } from './memoryD1';
import { signJwt } from '../jwt';
import { userDb } from '../userDb';
import { middleware } from '../../middleware';
import { GET as ytSearchGET } from '../../app/api/yt-search/route';
import { GET as ytAudioGET } from '../../app/api/yt-audio/route';
import { GET as lyricsGET } from '../../app/api/lyrics/route';
import { useSessionGuard } from '../../components/main-app/useSessionGuard';

// Conexiones app-servidor con las rutas reales; YouTube y LRCLIB se simulan, nunca se llama a internet.
console.log('--- Running app/server connection tests ---');

const JWT_SECRET = 'test_connections_secret_0123456789abcdef';
process.env.JWT_SECRET = JWT_SECRET;
installMemoryD1();

const g = globalThis as any;
const define = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
const DAY_MS = 86_400_000;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

async function testMiddleware(cookie: string) {
  const realDb = g.DB;
  const failTimes = (times: number) => {
    let calls = 0;
    g.DB = {
      ...realDb,
      prepare: (sql: string) => {
        if (calls++ < times) throw new Error('D1 no disponible');
        return realDb.prepare(sql);
      },
    };
  };
  const visit = (path: string) => middleware(new NextRequest(`http://localhost:9005${path}`, { headers: { cookie } }));

  failTimes(1);
  assert.equal((await visit('/')).headers.get('location'), null, 'Un fallo puntual de D1 no expulsa');

  failTimes(Infinity);
  const down = await visit('/');
  assert.ok(down.headers.get('location')?.includes('/login?reason=error'), 'Con D1 caída no se da acceso');
  assert.equal(down.headers.get('set-cookie'), null, 'Pero la sesión se conserva');
  assert.equal((await visit('/login?reason=error')).headers.get('set-cookie'), null);
  assert.equal((await visit('/login')).headers.get('set-cookie'), null);

  g.DB = realDb;
  assert.equal(new URL((await visit('/login')).headers.get('location')!).pathname, '/', 'Al recuperarse vuelve a entrar');
  assert.ok((await visit('/login?reason=ended')).headers.get('set-cookie'), 'Una sesión terminada sí se borra');
  console.log('✅ Un fallo de la base de datos no cierra la sesión');
}

async function testYtSearch(cookie: string) {
  const search = () => ytSearchGET(new Request('http://localhost:9005/api/yt-search?q=tema', { headers: { cookie } }));
  const page = (contents: unknown[]) => ({
    contents: { twoColumnSearchResultsRenderer: { primaryContents: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents } }] } } } },
  });

  define('fetch', async () => new Response('', { status: 429 }));
  assert.equal((await search()).status, 502, 'YouTube caído no es "sin resultados"');

  define('fetch', async (url: string) => (url.includes('youtubei') ? json(page([])) : new Response('', { status: 429 })));
  const empty = await search();
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), [], 'Búsqueda respondida sin resultados');
  console.log('✅ yt-search distingue un fallo de una búsqueda vacía');
}

async function testYtAudio(cookie: string) {
  let extractions = 0;
  let linkStatus = 503;
  define('fetch', async (url: string) => {
    if (url.includes('/watch')) return new Response('');
    if (url.includes('/player')) {
      extractions++;
      return json({ streamingData: { adaptiveFormats: [{ itag: 140, mimeType: 'audio/mp4', url: 'https://media.example.com/a' }] } });
    }
    return new Response('x', { status: linkStatus, headers: { 'content-type': 'audio/mp4' } });
  });
  const play = () =>
    ytAudioGET(new Request('http://localhost:9005/api/yt-audio?videoId=abcdefghijk', { headers: { cookie } }));

  assert.equal((await play()).status, 502);
  linkStatus = 200;
  assert.equal((await play()).status, 200);
  assert.equal(extractions, 2, 'El reintento pide un enlace nuevo en vez de repetir el roto');
  assert.equal((await play()).status, 200);
  assert.equal(extractions, 2, 'Un enlace bueno sí se reutiliza');
  console.log('✅ yt-audio no guarda enlaces rotos');
}

async function testLyrics(cookie: string) {
  const asked = async (title: string, artist: string) => {
    let first = '';
    define('fetch', async (url: string) => {
      first ||= url;
      return json({ trackName: title, syncedLyrics: '[00:01.00] una línea cualquiera' });
    });
    const query = new URLSearchParams({ track_name: title, artist_name: artist });
    await lyricsGET(new Request(`http://localhost:9005/api/lyrics?${query}`, { headers: { cookie } }));
    const params = new URL(first).searchParams;
    return [params.get('track_name'), params.get('artist_name')];
  };
  assert.deepEqual(await asked('Anti-Hero', 'Jay-Z'), ['Anti-Hero', 'Jay-Z']);
  assert.deepEqual(await asked('Ob-La-Di, Ob-La-Da - Remastered 2009', 'The Beatles'), ['Ob-La-Di, Ob-La-Da', 'The Beatles']);
  assert.deepEqual(await asked('Tema | Video Oficial', 'Artista'), ['Tema', 'Artista']);
  assert.deepEqual(await asked('Tema- En vivo', 'Artista'), ['Tema', 'Artista']);
  console.log('✅ Las letras conservan los guiones propios del nombre');
}

/** Monta el hook una vez con un caché de membresía vencida y devuelve adónde se redirigió */
async function openWithExpiredCache(answer: () => Promise<Response>): Promise<string> {
  const storage = new Map([
    ['laclave_cached_session_user_v1', JSON.stringify({ id: 'u', email: 'a@example.com', expiresAt: new Date(Date.now() - DAY_MS).toISOString(), daysRemaining: 1 })],
  ]);
  const location = { href: '' };
  define('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  });
  define('window', Object.assign(new EventTarget(), { location }));
  define('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  define('fetch', answer);
  const effects: (() => void | (() => void))[] = [];
  const internals = (React as any).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const previous = internals.H;
  internals.H = {
    useRef: (current: unknown) => ({ current }),
    useState: (initial: unknown) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useCallback: (fn: unknown) => fn,
    useEffect: (fn: () => void) => void effects.push(fn),
  };
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- renderizador mínimo de este test
    useSessionGuard();
  } finally {
    internals.H = previous;
  }
  const cleanups = effects.map((run) => run());
  await new Promise((resolve) => setTimeout(resolve, 30));
  cleanups.forEach((cleanup) => cleanup?.());
  return location.href;
}

async function testRenewedMembership() {
  const renewed = { authenticated: true, serverTime: new Date().toISOString(), user: { id: 'u', email: 'a@example.com', expiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString(), daysRemaining: 30 } };
  assert.equal(await openWithExpiredCache(async () => json(renewed)), '', 'Renovado: entra sin volver a iniciar sesión');
  assert.equal(await openWithExpiredCache(async () => json({ reason: 'expired' }, 403)), '/login?reason=expired');
  assert.equal(await openWithExpiredCache(async () => json({}, 500)), '/login?reason=expired');
  assert.equal(
    await openWithExpiredCache(async () => { throw new TypeError('Failed to fetch'); }),
    '/login?reason=expired',
    'Sin poder consultar, una membresía vencida no da acceso'
  );
  console.log('✅ Quien renueva no es expulsado por la fecha guardada');
}

async function run() {
  const user = await userDb.createUser({ name: 'Alumno', email: 'conexiones@example.com', access_key: 'CLAVE-TEST-1234', daysDuration: 30 });
  const token = await signJwt({ sub: user.email, userId: user.id, tv: 1, exp: Math.floor(Date.now() / 1000) + 3600 }, JWT_SECRET);
  const cookie = `afinapp_session=${token}`;
  await testMiddleware(cookie);
  await testYtSearch(cookie);
  await testYtAudio(cookie);
  await testLyrics(cookie);
  await testRenewedMembership();
  console.log('🎉 ALL connection tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
