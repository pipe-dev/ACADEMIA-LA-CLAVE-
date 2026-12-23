import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { POST as loginPOST } from '../../app/api/auth/login/route';

// Regresion: el login es SOLO correo + clave. El backend aceptaba tambien el nombre del alumno
// o la parte del correo antes de la "@" (getUserByName), algo que nunca fue parte del producto.
//
// Se usa una cuenta BLOQUEADA: con la clave correcta el login responde 403 ACCOUNT_BLOCKED, lo que
// demuestra que la cuenta se encontro y la clave se verifico, sin llegar a crear la sesion
// (after() de next/server exige el contexto de peticion de Next, que no existe en este test).

console.log('--- Running login email-only tests ---');

const DAY_MS = 24 * 60 * 60 * 1000;
const JWT_SECRET = 'test_login_email_only_secret_0123456789abcdef';
const ENV_KEYS = ['JWT_SECRET', 'CLOUDFLARE_D1_ACCOUNT_ID', 'CLOUDFLARE_D1_DATABASE_ID', 'CLOUDFLARE_D1_API_TOKEN'] as const;
const savedEnv: Record<string, string | undefined> = {};
for (const key of ENV_KEYS) {
  savedEnv[key] = process.env[key];
  delete process.env[key];
}
process.env.JWT_SECRET = JWT_SECRET;

const g = globalThis as any;
const savedDb = g.DB;

const student = {
  id: 'usr_maria',
  name: 'Maria',
  email: 'maria.perez@example.com',
  access_key: 'CLAVE-123',
  status: 'blocked',
  expires_at: new Date(Date.now() + 30 * DAY_MS).toISOString(),
  created_at: new Date(Date.now() - 60 * DAY_MS).toISOString(),
  role: 'student',
  token_version: 1,
};

const userQueries: string[] = [];

// Emula las dos busquedas que ha tenido el login: por correo exacto y (codigo antiguo) por nombre/alias.
function resolveRows(sql: string, params: unknown[]): unknown[] {
  if (!/FROM users/i.test(sql)) return []; // rate_limits: sin fila -> el limitador usa su capa en memoria
  userQueries.push(sql);
  const lowered = params.map((p) => String(p).toLowerCase());
  const email = student.email.toLowerCase();
  if (/LOWER\(name\)/i.test(sql)) {
    const alias = email.split('@')[0];
    const matches = lowered.includes(student.name.toLowerCase()) || lowered.includes(`${alias}@%`);
    return matches ? [student] : [];
  }
  if (/LOWER\(email\) = \?/i.test(sql)) {
    return lowered.includes(email) ? [student] : [];
  }
  return [];
}

g.DB = {
  prepare(sql: string) {
    const exec = (params: unknown[]) => ({
      all: async () => ({ results: resolveRows(sql, params) }),
      first: async () => resolveRows(sql, params)[0] ?? null,
      run: async () => ({ success: true, meta: {} }),
    });
    return { ...exec([]), bind: (...params: unknown[]) => exec(params) };
  },
};

async function login(username: string, key: string) {
  const res = await loginPOST(
    new NextRequest('http://localhost:9005/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.7' },
      body: JSON.stringify({ username, key }),
    })
  );
  const body: any = await res.json();
  return { status: res.status, code: body?.code, cookie: res.headers.get('set-cookie') };
}

async function run() {
  // 1. Nombre del alumno + clave correcta: rechazado como credencial invalida, sin sesion
  {
    const r = await login('Maria', 'CLAVE-123');
    assert.equal(r.status, 401, `El nombre no debe servir como usuario (status=${r.status}, code=${r.code})`);
    assert.equal(r.code, 'INVALID_CREDENTIALS');
    assert.equal(r.cookie, null, 'Un login rechazado no debe crear cookie de sesion');
  }

  // 2. Parte del correo antes de la "@" + clave correcta: tambien rechazado
  {
    const r = await login('maria.perez', 'CLAVE-123');
    assert.equal(r.status, 401, `El alias del correo no debe servir como usuario (status=${r.status}, code=${r.code})`);
    assert.equal(r.code, 'INVALID_CREDENTIALS');
  }

  // 3. Correo completo (con mayusculas y espacios) + clave correcta: la cuenta se encuentra y la clave
  //    se verifica; responde el estado real de la cuenta (bloqueada)
  {
    const r = await login('  Maria.Perez@Example.com ', 'clave-123');
    assert.equal(r.status, 403, `El correo debe encontrar la cuenta (status=${r.status}, code=${r.code})`);
    assert.equal(r.code, 'ACCOUNT_BLOCKED');
  }

  // 4. Correo correcto + clave incorrecta: credencial invalida (comportamiento intacto)
  {
    const r = await login('maria.perez@example.com', 'OTRA-CLAVE');
    assert.equal(r.status, 401);
    assert.equal(r.code, 'INVALID_CREDENTIALS');
  }

  // 5. Ninguna consulta busca por nombre
  assert.ok(userQueries.length > 0, 'El login debe consultar la tabla users');
  assert.ok(
    userQueries.every((sql) => !/LOWER\(name\)/i.test(sql)),
    'El login no debe buscar alumnos por nombre'
  );
}

run()
  .then(() => console.log('All login email-only tests passed successfully!'))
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
