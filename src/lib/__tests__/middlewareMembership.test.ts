import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { signJwt } from '../jwt';
import { middleware } from '../../middleware';

// Regresion: el claim `expiresAt` del JWT es una copia de la membresia al momento del login.
// Si la academia renueva despues, el middleware debe confiar en D1 y no expulsar al alumno
// con "Membresia Expirada" cuando pasa la fecha vieja.

console.log('--- Running middleware membership (stale JWT claim vs D1) tests ---');

const DAY_MS = 24 * 60 * 60 * 1000;
const JWT_SECRET = 'test_middleware_membership_secret_0123456789abcdef';
const ENV_KEYS = ['JWT_SECRET', 'CLOUDFLARE_D1_ACCOUNT_ID', 'CLOUDFLARE_D1_DATABASE_ID', 'CLOUDFLARE_D1_API_TOKEN'] as const;
const savedEnv: Record<string, string | undefined> = {};
for (const key of ENV_KEYS) {
  savedEnv[key] = process.env[key];
  delete process.env[key];
}
process.env.JWT_SECRET = JWT_SECRET;

const g = globalThis as any;
const savedDb = g.DB;

function installFakeD1(row: Record<string, unknown> | null): { queries: string[] } {
  const queries: string[] = [];
  const exec = {
    all: async () => ({ results: row ? [row] : [] }),
    first: async () => row,
    run: async () => ({ success: true, meta: {} }),
  };
  g.DB = {
    prepare: (sql: string) => ({
      ...exec,
      bind: (..._params: unknown[]) => {
        queries.push(sql);
        return exec;
      },
    }),
  };
  return { queries };
}

async function run() {
  const token = await signJwt(
    {
      sub: 'alumno@example.com',
      userId: 'usr_renovado',
      role: 'student',
      tv: 1,
      exp: Math.floor((Date.now() + 20 * DAY_MS) / 1000),
      // Membresia vieja vencida ayer (claim congelado en el login)
      expiresAt: new Date(Date.now() - DAY_MS).toISOString(),
    },
    JWT_SECRET
  );
  const makeRequest = (pathname: string, method = 'GET') =>
    new NextRequest(`http://localhost:9005${pathname}`, {
      method,
      headers: { cookie: `afinapp_session=${token}` },
    });
  const renewedRow = { status: 'active', expires_at: new Date(Date.now() + 30 * DAY_MS).toISOString(), token_version: 1 };
  const expiredRow = { status: 'active', expires_at: new Date(Date.now() - DAY_MS).toISOString(), token_version: 1 };

  // 1. Renovado en D1 + claim vencido: la navegacion GET pasa y la sesion se conserva
  {
    const d1 = installFakeD1(renewedRow);
    const res = await middleware(makeRequest('/'));
    assert.equal(res.headers.get('location'), null, 'Un alumno renovado no debe ser redirigido a /login');
    assert.equal(res.headers.get('set-cookie'), null, 'La cookie de sesion de un alumno renovado no debe borrarse');
    assert.ok(d1.queries.length > 0, 'Con D1 configurado la decision debe consultar la BD');
  }

  // 2. Renovado en D1 + peticion no-GET: tambien consulta D1 en vez de expulsar por el claim
  {
    const d1 = installFakeD1(renewedRow);
    const res = await middleware(makeRequest('/', 'POST'));
    assert.equal(res.headers.get('location'), null, 'Peticion no-GET de un alumno renovado no debe expulsarse');
    assert.ok(d1.queries.length > 0, 'Claim vencido en no-GET debe forzar verificacion en D1');
  }

  // 3. Vencido de verdad en D1: expulsion con reason=expired (comportamiento intacto)
  {
    installFakeD1(expiredRow);
    const res = await middleware(makeRequest('/'));
    const location = res.headers.get('location') || '';
    assert.ok(location.includes('/login?reason=expired'), `Membresia vencida en D1 debe expulsar (location=${location})`);
  }

  // 4. /login con claim vencido pero renovado en D1: redirige a la app sin cerrar la sesion
  {
    installFakeD1(renewedRow);
    const res = await middleware(makeRequest('/login'));
    const location = res.headers.get('location') || '';
    assert.equal(location ? new URL(location).pathname : '', '/', 'Renovado en /login debe volver a la app');
  }

  // 5. Sin D1 (desarrollo local con JSON): se mantiene la expulsion local por claim
  {
    delete g.DB;
    const res = await middleware(makeRequest('/'));
    const location = res.headers.get('location') || '';
    assert.ok(location.includes('/login?reason=expired'), `Sin D1 el claim vencido debe expulsar (location=${location})`);
  }
}

run()
  .then(() => console.log('All middleware membership tests passed successfully!'))
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => {
    if (savedDb === undefined) delete g.DB;
    else g.DB = savedDb;
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });
