import assert from 'node:assert/strict';
import * as React from 'react';
import { NextRequest } from 'next/server';
import { installMemoryD1 } from '../../../lib/__tests__/memoryD1';
import { signJwt } from '../../../lib/jwt';
import { userDb, UserRecord } from '../../../lib/userDb';
import { GET as progressGET, POST as progressPOST } from '../../../app/api/user/progress/route';
import { PATCH as adminPATCH } from '../../../app/api/admin/users/[id]/route';
import { useCloudProgressSync } from '../useCloudProgressSync';
import { INITIAL_UNITS, INITIAL_USER_STATS } from '../../../data/academyData';
import { applyLifePurchase } from '../../../utils/livesEngine';
import { getLocalCalendarDate, getYesterdayCalendarDate } from '../../../utils/streakPrompt';
import type { UserStats } from '../../../types';

// Varios dispositivos ejecutan el hook real contra la ruta y el SQL reales (base en memoria).
console.log('--- Running multi-device progress sync tests ---');

const JWT_SECRET = 'test_multi_device_sync_secret_0123456789abcdef';
const ADMIN_KEY = 'test_admin_key_multi_device_0123456789';
process.env.JWT_SECRET = JWT_SECRET;
process.env.ADMIN_SECRET = ADMIN_KEY;
installMemoryD1();

const g = globalThis as any;
const define = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// El guardado diferido (5 s) y la revisión periódica se disparan a mano: un temporizador de un dispositivo
// no debe saltar mientras otro tiene puestos sus globales
const realSetTimeout = globalThis.setTimeout;
define('setTimeout', (fn: () => void, ms = 0) => (ms >= 5000 ? 0 : realSetTimeout(fn, ms)));
define('setInterval', () => 0);

type Slot = { value?: any; deps?: unknown[]; cleanup?: (() => void) | void };
type Network = 'ok' | 'offline' | 'response-lost';

/** Un dispositivo: su almacenamiento, sus eventos y el hook montado con un renderizador mínimo */
class Device {
  storage = new Map<string, string>();
  win = new EventTarget();
  doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  network: Network = 'ok';
  stats!: UserStats;
  posts = 0;
  private slots: Slot[] = [];
  private mounted = false;

  constructor(public user: UserRecord, private cookie: string) {}

  static async create(user: UserRecord): Promise<Device> {
    const token = await signJwt(
      { sub: user.email, userId: user.id, tv: 1, exp: Math.floor(Date.now() / 1000) + 3600 },
      JWT_SECRET
    );
    const device = new Device(user, `afinapp_session=${token}`);
    await device.open();
    return device;
  }

  activate() {
    define('localStorage', {
      getItem: (k: string) => this.storage.get(k) ?? null,
      setItem: (k: string, v: string) => void this.storage.set(k, String(v)),
      removeItem: (k: string) => void this.storage.delete(k),
    });
    define('window', this.win);
    define('document', this.doc);
    define('navigator', { onLine: this.network !== 'offline' });
    define('fetch', async (url: string, init: RequestInit = {}) => {
      if (this.network === 'offline') throw new TypeError('Failed to fetch');
      const { signal: _signal, ...rest } = init;
      const request = new NextRequest(`http://localhost:9005${url}`, {
        ...(rest as any),
        headers: { 'content-type': 'application/json', cookie: this.cookie },
      });
      if (init.method === 'POST') this.posts++;
      const res = await (init.method === 'POST' ? progressPOST(request) : progressGET(request));
      if (this.network === 'response-lost' && init.method === 'POST') throw new TypeError('Failed to fetch');
      return res;
    });
  }

  async open() {
    this.activate();
    this.slots = [];
    const saved = this.storage.get('laclave_user_stats_v6');
    this.stats = saved ? { ...INITIAL_USER_STATS, ...JSON.parse(saved) } : { ...INITIAL_USER_STATS };
    if (!this.storage.has('laclave_units_v8')) this.storage.set('laclave_units_v8', JSON.stringify(INITIAL_UNITS));
    this.mounted = true;
    this.render();
    await this.settle();
  }

  /** Cierra la página sin dar tiempo a nada más */
  kill() {
    this.slots.forEach((slot) => slot.cleanup?.());
    this.mounted = false;
  }

  private setStats = (action: React.SetStateAction<UserStats>) => {
    this.stats = typeof action === 'function' ? action(this.stats) : action;
    this.render();
  };

  private render() {
    if (!this.mounted) return;
    let index = 0;
    const effects: (() => void)[] = [];
    const slot = () => (this.slots[index++] ??= {});
    const changed = (s: Slot, deps?: unknown[]) => !s.deps || !deps || deps.some((d, i) => !Object.is(d, s.deps![i]));
    const memo = (factory: () => unknown, deps?: unknown[]) => {
      const s = slot();
      if (changed(s, deps)) Object.assign(s, { value: factory(), deps });
      return s.value;
    };
    const internals = (React as any).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const previous = internals.H;
    internals.H = {
      useRef: (initial: unknown) => memo(() => ({ current: initial }), []),
      useState: (initial: unknown) => [memo(() => (typeof initial === 'function' ? initial() : initial), []), () => {}],
      useCallback: (fn: unknown, deps: unknown[]) => memo(() => fn, deps),
      useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
        const s = slot();
        if (!changed(s, deps)) return;
        s.deps = deps;
        effects.push(() => {
          s.cleanup?.();
          s.cleanup = fn();
        });
      },
    };
    try {
      this.useHook();
    } finally {
      internals.H = previous;
    }
    this.storage.set('laclave_user_stats_v6', JSON.stringify(this.stats));
    effects.forEach((run) => run());
  }

  private online = true;
  private session = { id: '', name: '' };
  private hydrateUnits = (raw: string | null) => void this.storage.set('laclave_units_v8', raw ?? JSON.stringify(INITIAL_UNITS));
  private hydrateQuests = (raw: string | null) =>
    void (raw ? this.storage.set('laclave_daily_quests_v5', raw) : this.storage.delete('laclave_daily_quests_v5'));
  private reset = (name?: string) => {
    this.hydrateUnits(null);
    this.hydrateQuests(null);
    this.setStats({ ...INITIAL_USER_STATS, name: name || INITIAL_USER_STATS.name });
  };

  private useHook() {
    if (this.session.id !== this.user.id) this.session = { id: this.user.id, name: this.user.name };
    // eslint-disable-next-line react-hooks/rules-of-hooks -- el renderizador mínimo de este test hace de React
    useCloudProgressSync({
      userStats: this.stats,
      setUserStats: this.setStats,
      isOnline: this.online,
      sessionUser: this.session,
      onHydrateUnits: this.hydrateUnits,
      onHydrateDailyQuests: this.hydrateQuests,
      onResetLocalState: this.reset,
    });
  }

  settle = () => wait(260);

  /** Juega algo en este dispositivo; no sincroniza por sí solo */
  play(change: (stats: UserStats) => Partial<UserStats>, lessonId?: string) {
    this.activate();
    if (lessonId) {
      const units = JSON.parse(this.storage.get('laclave_units_v8')!);
      units.forEach((u: any) => u.nodes.forEach((n: any) => n.id === lessonId && (n.status = 'completed')));
      this.storage.set('laclave_units_v8', JSON.stringify(units));
    }
    this.setStats((prev) => ({ ...prev, ...change(prev) }));
  }

  async sync() {
    this.activate();
    this.win.dispatchEvent(new Event('laclave_force_cloud_sync'));
    await this.settle();
  }

  async setNetwork(network: Network) {
    this.network = network;
    this.online = network !== 'offline';
    this.activate();
    this.render();
    await this.settle();
  }

  /** Oculta la app y vuelve a ella pasado un rato */
  async leaveAndReturn() {
    this.activate();
    this.doc.visibilityState = 'hidden';
    this.doc.dispatchEvent(new Event('visibilitychange'));
    await this.settle();
    this.doc.visibilityState = 'visible';
    const realNow = Date.now;
    Date.now = () => realNow() + 60_000;
    this.doc.dispatchEvent(new Event('visibilitychange'));
    Date.now = realNow;
    await this.settle();
  }

  lesson(id: string): string {
    const units = JSON.parse(this.storage.get('laclave_units_v8')!);
    return units.flatMap((u: any) => u.nodes).find((n: any) => n.id === id).status;
  }
}

const gain = (xp: number) => (s: UserStats) => ({ xp: s.xp + xp, lessonsCompleted: (s.lessonsCompleted || 0) + 1 });
let userCount = 0;
async function newStudent(): Promise<UserRecord> {
  userCount++;
  return userDb.createUser({
    name: `Alumno ${userCount}`,
    email: `alumno${userCount}@example.com`,
    access_key: 'CLAVE-1',
    daysDuration: 30,
  });
}
async function cloud(user: UserRecord) {
  const row = (await userDb.getUserProgress(user.id))!;
  return { row, data: JSON.parse(row.progress_data) };
}
/** Celular y PC abiertos con el mismo progreso de partida */
async function pair(startXp: number): Promise<[UserRecord, Device, Device]> {
  const user = await newStudent();
  const phone = await Device.create(user);
  phone.play(() => ({ xp: startXp, lives: 3, lastLifeLostAt: Date.now() }));
  await phone.sync();
  const pc = await Device.create(user);
  assert.equal(pc.stats.xp, startXp, 'Un dispositivo nuevo adopta la nube');
  return [user, phone, pc];
}
async function admin(user: UserRecord, body: unknown) {
  const res = await adminPATCH(
    new NextRequest(`http://localhost:9005/api/admin/users/${user.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-admin-key': ADMIN_KEY },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: user.id }) }
  );
  assert.equal(res.status, 200);
}

async function run() {
  const [n1, n2, n3] = INITIAL_UNITS[0].nodes.map((n) => n.id);

  {
    const [user, phone, pc] = await pair(200);
    phone.play(gain(50), n1);
    await phone.sync();
    pc.play(gain(20), n2); // la PC sigue con el estado viejo
    await pc.sync();
    const { row, data } = await cloud(user);
    assert.equal(row.xp, 270);
    assert.equal(data.userStats.lessonsCompleted, 2);
    assert.deepEqual([pc.lesson(n1), pc.lesson(n2)], ['completed', 'completed']);
    assert.equal(pc.stats.xp, 270);
    console.log('✅ 1. Dos dispositivos abiertos: se conservan los dos avances');
  }

  {
    const [user, phone, pc] = await pair(200);
    await pc.setNetwork('offline');
    pc.play(gain(30), n2);
    phone.play(gain(100), n1);
    await phone.sync();
    pc.kill(); // se cierra sin red y se abre con ella
    pc.network = 'ok';
    (pc as any).online = true;
    await pc.open();
    const { row } = await cloud(user);
    assert.equal(row.xp, 330);
    assert.deepEqual([pc.lesson(n1), pc.lesson(n2), pc.lesson(n3)], ['completed', 'completed', INITIAL_UNITS[0].nodes[2].status]);
    console.log('✅ 2. Lo hecho sin internet se suma a la nube');
  }

  {
    const [user, phone, pc] = await pair(200);
    phone.play((s) => applyLifePurchase(s).updatedStats);
    await phone.sync();
    pc.play(gain(10));
    await pc.sync();
    const { row, data } = await cloud(user);
    assert.equal(row.xp, 160, '200 - 50 de la compra + 10');
    assert.equal(data.userStats.xpSpent, 50);
    assert.equal(data.userStats.lives, 4, 'La vida comprada se conserva');
    console.log('✅ 3. Una compra en otro dispositivo no se deshace');
  }

  {
    const [user, phone, pc] = await pair(800);
    await admin(user, { xp: 100, streak: 4, name: 'Nombre Corregido' });
    pc.play(gain(10));
    await pc.sync();
    await phone.leaveAndReturn();
    const { row } = await cloud(user);
    assert.equal(row.xp, 110);
    assert.equal(row.streak, 4);
    assert.equal(phone.stats.xp, 110);
    assert.equal(phone.stats.name, 'Nombre Corregido');
    assert.equal((await userDb.getUserById(user.id))?.name, 'Nombre Corregido');
    console.log('✅ 4. Los cambios del panel mandan sobre los dispositivos');
  }

  {
    const [user, phone, pc] = await pair(200);
    phone.play(gain(50), n1);
    await phone.sync();
    await pc.leaveAndReturn();
    assert.equal(pc.stats.xp, 250);
    assert.equal(pc.lesson(n1), 'completed');
    const version = (await cloud(user)).row.updated_at;
    const posts = phone.posts + pc.posts;
    for (const device of [phone, pc, phone, pc]) await device.leaveAndReturn();
    assert.equal((await cloud(user)).row.updated_at, version, 'Sin cambios no se reescribe la nube');
    assert.equal(phone.posts + pc.posts, posts);
    console.log('✅ 5. Al volver a la app se ve lo nuevo, sin envíos de más');
  }

  {
    const [user, phone, pc] = await pair(200);
    await phone.leaveAndReturn();
    await phone.setNetwork('response-lost');
    phone.play(gain(50));
    await phone.sync(); // llega al servidor, pero la respuesta se pierde
    assert.equal((await cloud(user)).row.xp, 250);
    phone.kill();
    pc.play(gain(5));
    await pc.sync();
    phone.network = 'ok';
    await phone.open();
    phone.play(gain(1));
    await phone.sync();
    assert.equal((await cloud(user)).row.xp, 256, 'El XP confirmado a ciegas no se cuenta dos veces');
    console.log('✅ 6. Un envío sin respuesta no duplica XP');
  }

  {
    const [user, phone, pc] = await pair(200);
    const claim = (device: Device, date: string, streak: number) => {
      device.storage.set('laclave_streak_claimed_date', date);
      device.play(() => ({ streak }));
    };
    claim(phone, getYesterdayCalendarDate(), 6);
    await phone.sync();
    claim(pc, getLocalCalendarDate(), 1); // la PC no sabía lo de ayer
    await pc.sync();
    assert.equal((await cloud(user)).row.streak, 7);
    console.log('✅ 7. La racha continúa entre dispositivos');
  }

  {
    const [, phone] = await pair(900);
    phone.play(gain(0), n1);
    phone.kill();
    const other = await newStudent();
    const token = await signJwt(
      { sub: other.email, userId: other.id, tv: 1, exp: Math.floor(Date.now() / 1000) + 3600 },
      JWT_SECRET
    );
    phone.user = other;
    (phone as any).cookie = `afinapp_session=${token}`;
    await phone.open();
    phone.play(gain(5));
    await phone.sync();
    const { row } = await cloud(other);
    assert.equal(row.xp, 5);
    assert.equal(phone.lesson(n1), INITIAL_UNITS[0].nodes[0].status);
    console.log('✅ 8. Otra cuenta en el mismo dispositivo no hereda progreso');
  }

  console.log('🎉 ALL multi-device sync tests passed!');
}

run().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  }
);
