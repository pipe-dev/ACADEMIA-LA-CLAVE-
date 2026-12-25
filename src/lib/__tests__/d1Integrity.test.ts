import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { installMemoryD1 } from './memoryD1';
import { userDb, DuplicateEmailError } from '../userDb';
import { checkRateLimitDistributed } from '../securityService';
import { GET as backupGET, POST as backupPOST } from '../../app/api/admin/backup/route';
import { POST as usersPOST } from '../../app/api/admin/users/route';

console.log('--- Running D1 integrity tests ---');

const ADMIN_KEY = 'test_admin_key_d1_integrity_0123456789';
process.env.ADMIN_SECRET = ADMIN_KEY;

const sqlite = installMemoryD1();

const count = (table: string) => (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const adminRequest = (path: string, body?: unknown) =>
  new NextRequest(`http://localhost:9005${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', 'x-admin-key': ADMIN_KEY },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const newUser = (email: string) =>
  userDb.createUser({ name: 'Alumno', email, access_key: 'CLAVE-1', daysDuration: 30 });

async function run() {
  // 1. Correo repetido en altas simultáneas
  const ana = await newUser('ana@example.com');
  await assert.rejects(newUser('ana@example.com'), DuplicateEmailError);
  const beto = await newUser('beto@example.com');
  const responses = await Promise.all(
    [1, 2].map(() => usersPOST(adminRequest('/api/admin/users', { name: 'Caro', email: 'caro@example.com' })))
  );
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  console.log('✅ Un alta duplicada responde 409, nunca 500');

  // 2. Progreso por ID y por correo
  const save = (u: { id: string; email: string }, xp: number) =>
    userDb.saveUserProgress({ userId: u.id, userEmail: u.email, xp, level: 1, streak: 0, progressData: '{}' });
  await save(ana, 50);
  await save(beto, 70);
  assert.equal((await userDb.getUserProgress(beto.id))?.xp, 70);
  assert.equal((await userDb.getUserProgress('ANA@example.com'))?.xp, 50);
  console.log('✅ El progreso se encuentra por ID y por correo');

  // 3. Borrado: completo o nada
  sqlite.prepare("INSERT INTO user_singer_codes VALUES (?, 'ANA-1', 'x'), (?, 'BETO-1', 'x')").run(ana.id, beto.id);
  sqlite.exec("INSERT INTO friendships VALUES ('ANA-1','BETO-1','x'), ('BETO-1','OTRO','x')");
  sqlite.exec("CREATE TRIGGER falla BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT, 'fallo simulado'); END");
  await assert.rejects(userDb.deleteUser(ana.id));
  assert.equal(count('user_progress'), 2, 'Un borrado fallido no debe perder el progreso');
  assert.equal(count('friendships'), 2);
  sqlite.exec('DROP TRIGGER falla');
  await userDb.deleteUser(ana.id);
  assert.equal(await userDb.getUserById(ana.id), null);
  assert.equal(await userDb.getUserProgress(ana.id), null);
  assert.equal(count('friendships'), 1, 'Solo se borran las amistades del alumno eliminado');
  assert.equal(count('user_singer_codes'), 1);
  console.log('✅ deleteUser borra todo o nada');

  // 4. Restauración: ida y vuelta, y todo o nada
  await userDb.incrementUserTokenVersion(beto.id);
  const { backup } = await (await backupGET(adminRequest('/api/admin/backup'))).json();
  await userDb.deleteUser(beto.id);
  const ok = await backupPOST(adminRequest('/api/admin/backup', { backup }));
  assert.equal(ok.status, 200);
  assert.equal((await userDb.getUserProgress(beto.id))?.xp, 70);
  assert.equal((await userDb.getUserById(beto.id))?.token_version, 2, 'Las sesiones revocadas siguen revocadas');

  const before = JSON.stringify(sqlite.prepare('SELECT * FROM users ORDER BY id').all());
  const broken = {
    users: [
      { ...beto, name: 'CAMBIADO' },
      { ...beto, id: 'usr_otro', email: 'beto@example.com' }, // correo repetido: falla a mitad
    ],
  };
  const bad = await backupPOST(adminRequest('/api/admin/backup', { backup: broken }));
  assert.equal(bad.status, 500);
  assert.equal(JSON.stringify(sqlite.prepare('SELECT * FROM users ORDER BY id').all()), before);
  console.log('✅ La restauración se aplica completa o no cambia nada');

  // 5. rate_limits retira solo lo vencido
  sqlite.exec('DELETE FROM rate_limits');
  sqlite.prepare("INSERT INTO rate_limits VALUES ('vieja', 1, 1, 2), ('vigente', 1, 1, ?)").run(Date.now() + 60000);
  const realRandom = Math.random;
  Math.random = () => 0;
  try {
    assert.equal((await checkRateLimitDistributed('nueva', 5)).allowed, true);
  } finally {
    Math.random = realRandom;
  }
  const keys = sqlite.prepare('SELECT rate_key FROM rate_limits ORDER BY rate_key').all().map((r: any) => r.rate_key);
  assert.deepEqual(keys, ['nueva', 'vigente']);
  console.log('✅ rate_limits retira solo las filas vencidas');
  console.log('🎉 ALL D1 integrity tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
