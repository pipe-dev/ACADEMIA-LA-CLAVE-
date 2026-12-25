import assert from 'node:assert/strict';
import * as React from 'react';

// Hooks y componentes reales montados con un renderizador mínimo.
console.log('--- Running game flow tests ---');

// Node no sabe cargar los estilos que importan los componentes
require.extensions['.css'] = () => {};

const define = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
const storage = new Map<string, string>();
define('localStorage', {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, String(v)),
  removeItem: (k: string) => void storage.delete(k),
});
define('window', new EventTarget());
define('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
define('navigator', { onLine: true, userAgent: 'test' });
define('setInterval', () => 0);
// Sin AudioContext en Node, el servicio de audio avisa en cada sonido
console.warn = () => {};

type Slot = { value?: any; deps?: unknown[]; set?: unknown; queue?: any[]; cleanup?: any };

function mount<T>(body: () => T) {
  const slots: Slot[] = [];
  const view = { current: undefined as T, batch };
  let batching = false;
  let rendering = false;
  let dirty = false;
  /** Como un evento de React: los cambios de estado se aplican juntos al terminar */
  function batch(event: () => void) {
    batching = true;
    event();
    batching = false;
    render();
  }
  function render() {
    if (batching) return;
    if (rendering) {
      dirty = true;
      return;
    }
    rendering = true;
    do {
      dirty = false;
      let index = 0;
      const effects: (() => void)[] = [];
      const slot = () => (slots[index++] ??= {});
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
        useMemo: memo,
        useCallback: (fn: unknown, deps: unknown[]) => memo(() => fn, deps),
        useState: (initial: any) => {
          const s = slot();
          if (!s.set) {
            s.value = typeof initial === 'function' ? initial() : initial;
            s.queue = [];
            s.set = (action: any) => {
              s.queue!.push(action);
              render();
            };
          }
          for (const action of s.queue!.splice(0)) s.value = typeof action === 'function' ? action(s.value) : action;
          return [s.value, s.set];
        },
        useEffect: (fn: () => any, deps?: unknown[]) => {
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
        view.current = body();
      } finally {
        internals.H = previous;
      }
      effects.forEach((run) => run());
    } while (dirty);
    rendering = false;
  }
  render();
  return view;
}

/** Busca en el árbol devuelto por un componente */
function find(node: any, match: (n: any) => boolean): any {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = find(child, match);
      if (hit) return hit;
    }
    return null;
  }
  if (!node || typeof node !== 'object') return null;
  if (match(node)) return node;
  return find(node.props?.children, match);
}

async function run() {
  const { useGlobalGameState } = await import('../useGlobalGameState');
  const { emitQuestEvent, generateDailyQuests, SLOT_1_TUNER_POOL, SLOT_2_ACADEMY_POOL, SLOT_3_PRACTICE_POOL } =
    await import('../../../utils/dailyQuestsEngine');
  const { INITIAL_UNITS, INITIAL_USER_STATS } = await import('../../../data/academyData');
  const { SettingsModal } = await import('../../SettingsModal');
  const { SettingsProfileForm } = await import('../../settings/SettingsProfileForm');
  const noop = () => {};
  const game = () =>
    mount(() =>
      useGlobalGameState({
        activeTab: 'academia',
        isOnline: true,
        onOpenUnit1Celebration: noop,
        onOpenUnit2Celebration: noop,
        onOpenUnit3Celebration: noop,
        onOpenUnit4Celebration: noop,
        onSetActiveTab: noop,
      } as any)
    );

  // 1. La insignia "Graduado Unidad 1" llega con la última lección, no con la siguiente
  const units = INITIAL_UNITS.map((u, i) => ({
    ...u,
    nodes: u.nodes.map((n, j) => ({
      ...n,
      status: i > 0 ? 'locked' : j < u.nodes.length - 1 ? 'completed' : 'current',
    })),
  }));
  storage.set('laclave_units_v8', JSON.stringify(units));
  const academy = game();
  const badge = () => academy.current.userStats.badges?.find((b) => b.id === 'badge_18');
  assert.equal(Boolean(badge()?.unlocked), false);
  const lastNode = units[0].nodes[units[0].nodes.length - 1];
  academy.batch(() => academy.current.handleCompleteNode(lastNode.id, 10));
  assert.equal(badge()?.unlocked, true);
  assert.equal(academy.current.units[0].nodes.every((n) => n.status === 'completed'), true);
  assert.equal(academy.current.units[1].nodes[0].status, 'current');
  assert.ok(academy.current.toasts.some((t) => t.type === 'badge'), 'debe avisar de la insignia');

  // 2. Tras medianoche el avance cuenta para las misiones de hoy
  storage.clear();
  (globalThis as any).window = new EventTarget();
  const RealDate = Date;
  let offset = 0;
  class ShiftedDate extends RealDate {
    constructor(...args: any[]) {
      if (args.length) super(...(args as [any]));
      else super(RealDate.now() + offset);
    }
    static now() {
      return RealDate.now() + offset;
    }
  }
  define('Date', ShiftedDate);
  const night = game();
  offset = 24 * 3600 * 1000;
  const pools = [...SLOT_1_TUNER_POOL, ...SLOT_2_ACADEMY_POOL, ...SLOT_3_PRACTICE_POOL];
  const { getTodayStr } = await import('../../../utils/streakPrompt');
  const today = getTodayStr();
  const target = generateDailyQuests(today)[0];
  emitQuestEvent(pools.find((p) => target.id.startsWith(p.id + '_'))!.eventType, 1);
  const updated = night.current.quests.find((q) => q.id === target.id);
  assert.ok(updated, 'deben estar cargadas las misiones de hoy');
  assert.equal(updated!.progress, 1);
  assert.equal(JSON.parse([...storage.entries()].find(([k]) => k.includes('quest'))![1]).date, today);
  define('Date', RealDate);

  // 3. Guardar el perfil sin haber calibrado no inventa una tesitura
  const save = (stats: any, edit?: (form: any) => void) => {
    let saved: any;
    const view = mount(() =>
      (SettingsModal as any)({ userStats: { ...INITIAL_USER_STATS, ...stats }, onUpdateStats: (s: any) => (saved = s), onClose: noop })
    );
    const form = () => find(view.current, (n) => n.type === SettingsProfileForm).props;
    edit?.(form());
    find(view.current, (n) => n.type === 'button' && n.props.children === 'Guardar Cambios').props.onClick();
    return saved;
  };
  storage.clear();
  const uncalibrated = save({ name: 'Ana' });
  assert.equal(uncalibrated.name, 'Ana');
  assert.equal('vocalRange' in uncalibrated, false);
  assert.equal('vocalRangeData' in uncalibrated, false);
  assert.equal(storage.has('laclave_voice_gender'), false);
  assert.equal(storage.has('laclave_vocal_range_saved'), false);

  // 4. Elegirla a mano sí la guarda, y un rango medido de contralto sobrevive aunque la etiqueta vieja fuera 'Alto'
  storage.clear();
  const chosen = save({}, (form) => form.onVocalRangeChange('Soprano'));
  assert.equal(chosen.vocalRangeData.classification, 'Soprano');
  assert.equal(storage.get('laclave_voice_gender'), 'femenino');
  storage.clear();
  const measured = { classification: 'Contralto', noteMin: 'Mi3', noteMax: 'Re5', minHz: 165, maxHz: 587, gender: 'femenino' };
  const contralto = save({ vocalRange: 'Alto', vocalRangeData: measured });
  assert.equal(contralto.vocalRange, 'Contralto');
  assert.deepEqual(contralto.vocalRangeData, measured);

  console.log('✅ game flows: all tests passed');
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
