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

  // 5. Karaoke en pausa: el botón del micrófono solo cambia la preferencia y no se puntúa sin música
  storage.clear();
  const { audioService } = await import('../../../utils/audioService');
  const { useKaraokeEngine } = await import('../../practica/useKaraokeEngine');
  let micRequests = 0;
  define('navigator', { onLine: true, userAgent: 'test', mediaDevices: {} });
  (audioService as any).acquireMicrophoneStream = async () => {
    micRequests++;
    throw new Error('sin micrófono');
  };
  define('requestAnimationFrame', () => 0);
  define('cancelAnimationFrame', noop);
  const karaoke = mount(() => useKaraokeEngine({ selectedTrack: null, isCourtesySongActive: false }));
  assert.equal(karaoke.current.isMicEnabled, true);
  await karaoke.current.toggleMic();
  assert.equal(micRequests, 0, 'en pausa no debe encender el micrófono');
  assert.equal(karaoke.current.isMicEnabled, false);
  await karaoke.current.toggleMic();
  assert.equal(karaoke.current.isMicEnabled, true);
  for (let i = 0; i < 30; i++) karaoke.current.handleHitUpdate(true);
  assert.equal(karaoke.current.score, 0, 'en pausa no debe sumar puntos');

  // 6. Con la canción ya evaluada, el micrófono no vuelve a grabar encima
  karaoke.current.hasCompletedRef.current = true;
  karaoke.current.setIsPlaying(true);
  await karaoke.current.toggleMic();
  assert.equal(micRequests, 0, 'escuchando la grabación no debe encender el micrófono');

  // 7. Apagar "pantalla encendida" se respeta al volver a la app
  const pwa = await import('../../../utils/pwaFeatures');
  let locks = 0;
  define('navigator', { wakeLock: { request: async () => (locks++, Object.assign(new EventTarget(), { released: false })) } });
  pwa.setScreenWakeLockWanted(false);
  assert.equal(await pwa.enableScreenWakeLock(), false);
  assert.equal(locks, 0);
  pwa.setScreenWakeLockWanted(true);
  assert.equal(await pwa.enableScreenWakeLock(), true);

  // 8. Cambiar de pestaña antes de que abra el tutorial lo cancela sin darlo por visto
  const { triggerSectionTour, TOUR_KEYS } = await import('../../../utils/tour');
  let tours = 0;
  define('document', Object.assign(new EventTarget(), { visibilityState: 'visible', querySelector: () => null }));
  window.addEventListener('laclave_tour_section_started', () => tours++);
  triggerSectionTour('progreso')!();
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(tours, 0);
  assert.equal(storage.has(TOUR_KEYS.progreso), false);

  // 9. Letra con versos repetidos: cada marca es una línea y quedan en orden
  const { fetchLyrics } = await import('../../../lib/fetch-lyrics');
  (window as any).location = { origin: '' };
  const syncedLyrics = '[00:10.00][01:20.50] Coro\n[00:30.00] Verso\n[00:40.00]';
  define('fetch', async () => ({ ok: true, json: async () => [{ trackName: 'Tema', artistName: 'Artista', syncedLyrics }] }));
  assert.deepEqual((await fetchLyrics('Tema', 'Artista'))!.parsedLyrics, [
    { time: 10, text: 'Coro' },
    { time: 30, text: 'Verso' },
    { time: 80.5, text: 'Coro' },
  ]);
  const { cleanTrackTitle } = await import('../../../lib/fetch-top-tracks');
  assert.equal(cleanTrackTitle('Tema [feat. Otro]'), 'Tema');

  // 10. Video terminado: al reabrir la lección empieza desde el principio
  const { rememberPlaybackTime, nodeVideoPlaybackTimes } = await import('../../lesson-modal/videoPlaybackUtils');
  rememberPlaybackTime('n', 40, false);
  assert.equal(nodeVideoPlaybackTimes.get('n'), 40);
  rememberPlaybackTime('n', 299, true);
  assert.equal(nodeVideoPlaybackTimes.has('n'), false);

  // 11. Reto de estabilidad: el tiempo de aceptar el permiso no gasta los 10 segundos
  const { useStabilityEngine } = await import('../../stability/useStabilityEngine');
  let clock = 1000;
  let frame: () => void = noop;
  let allowMic: (ok: boolean) => void = noop;
  define('performance', { now: () => clock });
  define('requestAnimationFrame', (fn: () => void) => ((frame = fn), 1));
  define('fetch', async () => ({ ok: false }));
  let sing: (hz: number) => void = noop;
  (audioService as any).startMicrophone = (onPitch: (hz: number) => void) => {
    sing = onPitch;
    return new Promise((done) => (allowMic = done));
  };
  const stability = mount(() => useStabilityEngine({ isOpen: true }));
  const starting = stability.current.startChallenge();
  clock += 8000;
  allowMic(true);
  await starting;
  const sustain = (ms: number, hz: number) => {
    sing(hz);
    for (let t = 0; t < ms && stability.current.phase === 'singing'; t += 50) {
      clock += 50;
      frame();
    }
  };
  // Tomar aire no gasta tiempo; una nota sostenida con cortes breves llega a los 10 s de la insignia
  const hz = stability.current.selectedNote.frequency;
  sustain(4000, 0);
  assert.equal(stability.current.timeLeft, 10);
  sustain(5100, hz);
  assert.equal(stability.current.timeLeft, 5);
  sustain(200, 0);
  sustain(6000, hz);
  assert.equal(stability.current.phase, 'results');
  assert.equal(stability.current.finalScore, 10);
  const { evaluateBadges } = await import('../../../utils/badgeHelper');
  assert.equal(evaluateBadges(INITIAL_USER_STATS).find((b) => b.id === 'badge_44')?.unlocked, true);

  // Soltar la nota de verdad sí descuenta, y sin cantar el reto termina solo
  const attempt = async (sing: () => void) => {
    const started = stability.current.startChallenge();
    allowMic(true);
    await started;
    sing();
    assert.equal(stability.current.phase, 'results');
    return stability.current.finalScore;
  };
  const broken = await attempt(() => (sustain(3000, hz), sustain(2000, 0), sustain(9000, hz)));
  assert.ok(broken > 7 && broken < 8.5, `con 2 s de silencio no llega a 10 (${broken})`);
  assert.equal(await attempt(() => sustain(25000, 0)), 0);

  // 12. Una nota que seguía cargando no suena después de detenerla
  const { voicePlayback } = await import('../../../utils/voicePlaybackService');
  let sounded = 0;
  const param = new Proxy({}, { get: () => noop });
  const audioNode = () => new Proxy({ start: () => sounded++ } as any, { get: (t, k) => t[k] ?? (k === 'gain' ? param : noop) });
  (audioService as any).getAudioContext = () => ({
    state: 'running',
    currentTime: 0,
    decodeAudioData: async () => ({ duration: 1 }),
    createBufferSource: () => new Proxy(audioNode(), { get: (t, k) => (k === 'playbackRate' ? param : t[k]) }),
    createGain: audioNode,
    createDynamicsCompressor: () => new Proxy({}, { get: (_, k) => (k === 'connect' ? noop : param) }),
  });
  let finishDownload: () => void = noop;
  define('fetch', () => new Promise((done) => (finishDownload = () => done({ ok: true, arrayBuffer: async () => null }))));
  const note = { midi: 60, frequency: 261.63 };
  const cancelledNote = voicePlayback.playVoiceNote(note, 'femenino');
  voicePlayback.stopActiveSound();
  finishDownload();
  await cancelledNote;
  assert.equal(sounded, 0, 'la nota cancelada no debe sonar');
  const heardNote = voicePlayback.playVoiceNote(note, 'femenino');
  finishDownload();
  await heardNote;
  assert.equal(sounded, 1, 'la nota sin cancelar sí suena');
  audioService.stopMicrophone();

  // 13. La racha exige 5 minutos reales: solo suma mientras se practica y con la app a la vista
  storage.clear();
  const { emitMicActive, isMicActiveGlobal } = await import('../../../utils/micEvents');
  const { getPracticeSecondsToday } = await import('../../../utils/practiceTime');
  const { emitStreakEligibleAction } = await import('../../../utils/streakPrompt');
  Object.values(TOUR_KEYS).forEach((key) => storage.set(key as string, 'true'));
  const timers: (() => void)[] = [];
  define('setInterval', (fn: () => void, ms: number) => (ms === 1000 && timers.push(fn), 0));
  const streak = game();
  const seconds = (n: number) => {
    for (let i = 0; i < n; i++) timers.forEach((tick) => tick());
  };
  karaoke.current.setIsPlaying(false); // la canción del bloque 6 seguía sonando
  assert.equal(isMicActiveGlobal(), false);
  seconds(400);
  assert.equal(getPracticeSecondsToday(), 0, 'mirar la app no es practicar');
  emitMicActive(true);
  seconds(299);
  emitStreakEligibleAction();
  assert.equal(streak.current.streakPromptOpen, false, 'con 4:59 aún no se enciende');
  (document as any).visibilityState = 'hidden';
  seconds(60);
  assert.equal(getPracticeSecondsToday(), 299);
  (document as any).visibilityState = 'visible';
  seconds(1);
  assert.ok(streak.current.toasts.some((t) => t.title.includes('5 minutos')));
  emitStreakEligibleAction();
  assert.equal(streak.current.streakPromptOpen, true);
  emitMicActive(false);

  // 14. Las lecciones recientes no dicen "Hoy" para siempre
  const { lessonDateLabel } = await import('../../progreso/ProgresoRecentLessons');
  const at = (daysAgo: number) =>
    lessonDateLabel({ id: `u1-node1-${new Date().setDate(new Date().getDate() - daysAgo)}`, completedAt: 'Hoy, 10:00' });
  assert.match(at(0), /^Hoy, /);
  assert.match(at(1), /^Ayer, /);
  assert.doesNotMatch(at(5), /Hoy|Ayer/);

  // 15. Suspender un examen cuesta la vida aunque se cierre o se reintente antes de que termine la animación
  const { LessonModal } = await import('../../LessonModal');
  const { QuizQuestionsView } = await import('../../lesson-modal/QuizQuestionsView');
  const { StarResultsView } = await import('../../lesson-modal/StarResultsView');
  const examNode = INITIAL_UNITS[3].nodes.find((n) => n.type === 'exam' || n.id === 'u4-node33.5')!;
  const failExam = (lives: number) => {
    const state = { lost: 0, closed: false };
    const view = mount(() =>
      (LessonModal as any)({
        node: { ...examNode, youtubeId: undefined, status: 'current' },
        userStats: { ...INITIAL_USER_STATS, lives },
        onClose: () => (state.closed = true),
        onCompleteNode: noop,
        onLoseLife: () => state.lost++,
      })
    );
    const part = (type: unknown) => find(view.current, (n) => n.type === type);
    find(view.current, (n) => n.type === 'button' && n.props.children === 'Comenzar Ejercicio').props.onClick();
    for (let i = 0; i < 5; i++) {
      const { activeQuestions, onSelectAnswer } = part(QuizQuestionsView).props;
      onSelectAnswer(i, (activeQuestions[i].correctAnswer + 1) % activeQuestions[i].options.length);
      part(QuizQuestionsView).props.onNextQuestion();
    }
    return { state, part, close: () => find(view.current, (n) => n.props?.['aria-label'] === 'Cerrar').props.onClick() };
  };
  const quit = failExam(3);
  quit.close();
  assert.deepEqual(quit.state, { lost: 1, closed: true });
  const retried = failExam(3);
  retried.part(StarResultsView).props.onRetry();
  assert.equal(retried.state.lost, 1);
  assert.ok(retried.part(QuizQuestionsView), 'con vidas vuelve a empezar');
  const lastLife = failExam(1);
  lastLife.part(StarResultsView).props.onRetry();
  assert.ok(lastLife.part(StarResultsView), 'sin vidas no se reintenta');
  lastLife.part(StarResultsView).props.onLoseLife('academia'); // la animación termina después
  lastLife.close();
  assert.equal(lastLife.state.lost, 1, 'se descuenta una sola vez');

  // 16. La copa: se puede salir sin micrófono, y si se corta vuelve el botón de activarlo
  const { Unit2CelebrationModal } = await import('../../Unit2CelebrationModal');
  const { useGlassVoiceTension } = await import('../../unit2-celebration/useGlassVoiceTension');
  let continued = 0;
  const glass = mount(() => (Unit2CelebrationModal as any)({ isOpen: true, onContinue: () => continued++ }));
  find(glass.current, (n) => n.props?.['aria-label'] === 'Cerrar').props.onClick();
  assert.equal(continued, 1);
  (audioService as any).startMicrophone = async () => (emitMicActive(true), true);
  const tension = mount(() => useGlassVoiceTension({ isOpen: true, isShattered: false, onShatter: noop }));
  await tension.current.handleStart();
  assert.equal(tension.current.isActive, true);
  emitMicActive(false);
  assert.equal(tension.current.isActive, false);

  // 17. Búsqueda del karaoke: fuera recopilatorios, no los remixes ni lo que el alumno pidió
  const { isCompilationTitle } = await import('../../../lib/ytSearchFilter');
  assert.equal(isCompilationTitle('MIX Baladas - Grandes Éxitos', 'baladas letra'), true);
  assert.equal(isCompilationTitle('Tusa (Remix) Letra', 'tusa letra'), false);
  assert.equal(isCompilationTitle('Yellow (Album Version)', 'yellow letra'), false);
  assert.equal(isCompilationTitle('Viejitas pero bonitas', 'viejitas pero bonitas letra'), false);

  // 18. Textos de racha: "1 día", y sin racha no se menciona
  const { formatDays } = await import('../../../utils/streakPrompt');
  const { getRandomPracticeNotificationMessage } = await import('../../../utils/pwaFeatures');
  assert.equal(formatDays(1), '1 día');
  assert.equal(formatDays(2), '2 días');
  for (let i = 0; i < 300; i++) {
    assert.doesNotMatch(getRandomPracticeNotificationMessage(1).body, /\b1 días/);
    assert.doesNotMatch(getRandomPracticeNotificationMessage(0).body, /\b0\b/);
  }

  // 19. Karaoke: mientras busca no dice "No encontramos canciones"
  const { PracticaCatalogView } = await import('../../practica/PracticaCatalogView');
  const catalogText = (isSearching: boolean) => {
    const texts: string[] = [];
    const view = mount(() => (PracticaCatalogView as any)({
      searchQuery: 'tusa', onSearchChange: noop, selectedCategory: 'Todos', onSelectCategory: noop,
      displayedCatalog: [], isLoadingCatalog: false, isSearching, onSelectTrack: noop,
    }));
    find(view.current, (n) => { texts.push(...[n.props?.children].flat().filter((c: any) => typeof c === 'string')); return false; });
    return texts.join(' ');
  };
  assert.match(catalogText(true), /Buscando canciones/);
  assert.doesNotMatch(catalogText(true), /No encontramos/);
  assert.match(catalogText(false), /No encontramos/);
  define('navigator', { onLine: false, userAgent: 'test' });
  assert.match(catalogText(false), /No tienes conexión/);
  define('navigator', { onLine: true, userAgent: 'test' });

  // 20. Insignias: se encuentran aunque se escriba sin tildes
  const { ProgresoBadgesSection } = await import('../../progreso/ProgresoBadgesSection');
  const lockedBadge = { id: 'b1', title: 'Afinación Perfecta', description: 'x', category: 'Técnica', unlocked: false, progress: 0, maxProgress: 1 };
  const badges = mount(() => (ProgresoBadgesSection as any)({ allBadges: [lockedBadge] }));
  const search = (value: string) => {
    find(badges.current, (n) => n.props?.['aria-label'] === 'Buscar insignia').props.onChange({ target: { value } });
    return Boolean(find(badges.current, (n) => n.key === 'b1'));
  };
  assert.equal(search('afinacion '), true);
  assert.equal(search('ritmo'), false);

  // 21. Barras del sistema: siguen el tema de la app, no el del teléfono, y nunca hay dos etiquetas
  const { SYSTEM_BARS_BOOT_SCRIPT, applySystemBarColor } = await import('../../../utils/systemBars');
  const bootBars = (pathname: string, saved: Record<string, string>) => {
    const metas: any[] = [];
    const classes = new Set<string>();
    const doc = {
      documentElement: { classList: { add: (c: string) => classes.add(c) } },
      head: { appendChild: (m: any) => metas.push(m) },
      createElement: () => ({ attrs: {} as any, setAttribute(k: string, v: string) { this.attrs[k] = v; } }),
      querySelector: () => metas[0] ?? null,
    };
    new Function('document', 'location', 'localStorage', SYSTEM_BARS_BOOT_SCRIPT)(
      doc, { pathname }, { getItem: (k: string) => saved[k] ?? null });
    define('document', doc);
    return { color: () => metas.map((m) => m.attrs.content).join(), classes: () => [...classes].join() };
  };
  assert.equal(bootBars('/', {}).color(), '#f8f9ff');
  const darkBoot = bootBars('/', { laclave_dark_mode: 'true' });
  assert.deepEqual([darkBoot.color(), darkBoot.classes()], ['#071322', 'dark']);
  assert.equal(bootBars('/login', { laclave_dark_mode: 'true' }).classes(), '');
  const zenBoot = bootBars('/', { laclave_zen_mode: 'true' });
  assert.deepEqual([zenBoot.color(), zenBoot.classes()], ['#161719', 'dark,zen-mode']);
  applySystemBarColor(false, false);
  assert.equal(zenBoot.color(), '#f8f9ff');

  define('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));

  // 22. Un toque suena una vez, aunque lo pidan a la vez el aviso global y el propio botón
  let clicks = 0;
  const realVibrate = audioService.vibrate;
  audioService.vibrate = () => { clicks++; };
  (audioService as any).lastClickSoundAt = -Infinity;
  audioService.playClickSound();
  audioService.playClickSound();
  assert.equal(clicks, 1);
  audioService.vibrate = realVibrate;

  // 23. Evaluar mi voz: tocar dos veces mientras se pide el permiso abre el micrófono una sola vez
  const { VoiceEvalModal } = await import('../../VoiceEvalModal');
  let micOpens = 0;
  (audioService as any).startMicrophone = () => { micOpens++; return Promise.resolve(false); };
  localStorage.setItem('laclave_tuned_history', '{"roto":true}');
  const voiceEval = mount(() => (VoiceEvalModal as any)({ onClose: noop, isEmbeddedView: true }));
  const startTest = () => find(voiceEval.current, (n) => n.props?.onStartTest).props.onStartTest();
  await Promise.all([startTest(), startTest()]);
  assert.equal(micOpens, 1);
  await startTest();
  assert.equal(micOpens, 2);

  // 24. Temporadas: Navidad del 1 al 30 de diciembre, sin tocar Halloween
  const { isSeasonalEventActive } = await import('../../../utils/seasonalEvents');
  const navidad = (month: number, day: number, hour = 12) => isSeasonalEventActive('navidad', new Date(2026, month - 1, day, hour));
  assert.deepEqual([navidad(11, 30, 23), navidad(12, 1, 0), navidad(12, 30, 23), navidad(12, 31, 0)], [false, true, true, false]);
  assert.equal(isSeasonalEventActive('halloween', new Date(2026, 11, 25)), false);
  assert.equal(isSeasonalEventActive('halloween', new Date(2026, 9, 31)), true);

  // 25. Karaoke: el puntaje depende del tiempo cantado, no de los cuadros por segundo del celular
  const { useKaraokeScoring } = await import('../../practica/useKaraokeScoring');
  const realNow = performance.now;
  const singFor = (fps: number, seconds: number, breathMs: number) => {
    let clock = 1000;
    performance.now = () => clock;
    const h = mount(() => useKaraokeScoring());
    const run = (ms: number, isHit: boolean) => {
      for (let i = 0; i < (ms * fps) / 1000; i++) { clock += 1000 / fps; h.current.handleHitUpdate(isHit); }
    };
    run(seconds * 1000, true);
    run(breathMs, false);
    return { score: h.current.score, combo: h.current.comboCount };
  };
  const at60 = singFor(60, 10, 400);
  for (const fps of [30, 120]) {
    const other = singFor(fps, 10, 400);
    assert.ok(Math.abs(other.score - at60.score) <= at60.score * 0.03, `${fps} fps: ${other.score} frente a ${at60.score}`);
    assert.ok(other.combo > 0, 'una respiración corta no rompe la racha');
    assert.equal(singFor(fps, 2, 700).combo, 0);
  }
  performance.now = realNow;

  // 26. Practicar en el Afinador suma minutos a Progreso; en otra pestaña no, porque ya los suman ellas
  const practiceIn = (activeTab: string) => {
    storage.clear();
    timers.length = 0;
    const view = mount(() =>
      useGlobalGameState({
        activeTab,
        isOnline: true,
        onOpenUnit1Celebration: noop,
        onOpenUnit2Celebration: noop,
        onOpenUnit3Celebration: noop,
        onOpenUnit4Celebration: noop,
        onSetActiveTab: noop,
      } as any)
    );
    seconds(120);
    emitMicActive(true);
    seconds(180);
    emitMicActive(false);
    return view.current.userStats.todayPracticeMinutes;
  };
  define('setInterval', (fn: () => void, ms: number) => (ms === 1000 && timers.push(fn), 0));
  assert.equal(practiceIn('afinador'), 3);
  assert.equal(practiceIn('practica'), 0);

  // 27. Cerrar el menú tras ganar un nivel vuelve al Modo Libre; con el nivel en curso, no
  const { useAfinadorLevels } = await import('../../afinador/useAfinadorLevels');
  const modes: string[] = [];
  let micStarts = 0;
  const levels = mount(() => useAfinadorLevels({
    userNotePool: [{ name: 'Do', midi: 60, octave: 4, frequency: 261.63, fullName: 'Do4' }],
    gender: 'femenino',
    userStats: { ...INITIAL_USER_STATS, lives: 5 },
    onTuningStart: () => micStarts++, onTuningStop: noop, resetTugOfWar: noop, setGracePeriod: noop, setIsLevelFailed: noop,
    setTunerMode: (mode: string) => modes.push(mode),
    setDifficulty: noop,
  } as any));
  levels.batch(() => levels.current.startLevel('Fácil', 1));
  levels.batch(() => levels.current.closeLevelSelect());
  assert.deepEqual(modes, ['niveles']);
  levels.batch(() => levels.current.handleLevelVictory());
  levels.batch(() => levels.current.closeLevelSelect());
  assert.deepEqual(modes, ['niveles', 'libre']);
  assert.equal(micStarts, 2, 'el Modo Libre sigue escuchando después del nivel');
  levels.current.clearLevelTimers();

  // 28. La lección en video se da por vista en los últimos segundos, nunca antes de la mitad en videos cortos
  const { getEarnedLeadSeconds } = await import('../../lesson-modal/videoPlaybackUtils');
  assert.equal(getEarnedLeadSeconds(265), 9);
  assert.equal(getEarnedLeadSeconds(20), 3);

  console.log('✅ game flows: all tests passed');
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
