import assert from 'node:assert/strict';
import {
  collectSyncedLocalProgress,
  mergeSyncedLocalProgress,
  registerProgressFlusher,
  flushProgressBeforeLogout,
  isAccountSyncBlocked,
  resumeAccountSync,
} from '../accountStorage';
import { evaluateBadges } from '../badgeHelper';
import { claimDailyStreakAtomic, getLocalCalendarDate, getYesterdayCalendarDate } from '../streakPrompt';
import { INITIAL_USER_STATS } from '../../data/academyData';
import { applyLifePurchase } from '../livesEngine';
import { calculateLevelFromXP, getLifetimeXp } from '../levelHelper';

console.log('--- Running account progress sync tests ---');

// Mock localStorage/window en Node (las funciones comprueban window al llamarse, no al importarse)
const storage: Record<string, string> = {};
const mockLocalStorage = {
  getItem: (key: string) => storage[key] ?? null,
  setItem: (key: string, value: string) => { storage[key] = String(value); },
  removeItem: (key: string) => { delete storage[key]; },
  clear: () => {
    for (const k of Object.keys(storage)) delete storage[k];
  },
};
(globalThis as any).window = { dispatchEvent: () => true };
(globalThis as any).localStorage = mockLocalStorage;

const today = getLocalCalendarDate();
const yesterday = getYesterdayCalendarDate();

async function run() {
  // Historiales por fecha: viajan, se fusionan sin retroceder y descartan datos inválidos
  mockLocalStorage.clear();
  mockLocalStorage.setItem('laclave_daily_practice_log_v1', JSON.stringify({ [today]: 10, [yesterday]: 3 }));
  mockLocalStorage.setItem('laclave_active_dates_log', JSON.stringify([today]));
  const entry = (id: string, date: string) => ({ id, date, minPitch: 100, maxPitch: 400 });
  mockLocalStorage.setItem('laclave_vocal_range_history_v1', JSON.stringify([entry('eval-2', today)]));
  assert.equal(collectSyncedLocalProgress()['laclave_active_dates_log'], JSON.stringify([today]));
  mergeSyncedLocalProgress({
    laclave_daily_practice_log_v1: JSON.stringify({ [today]: 4, [yesterday]: 8, basura: 99 }),
    laclave_active_dates_log: JSON.stringify([yesterday, today, 7]),
    laclave_vocal_range_history_v1: JSON.stringify([entry('eval-1', yesterday), entry('eval-2', today), null]),
    laclave_unit4_flappy_record: '17',
  });
  assert.deepEqual(JSON.parse(storage['laclave_daily_practice_log_v1']), { [today]: 10, [yesterday]: 8 });
  assert.deepEqual(JSON.parse(storage['laclave_active_dates_log']), [yesterday, today]);
  assert.deepEqual(
    JSON.parse(storage['laclave_vocal_range_history_v1']).map((e: { id: string }) => e.id),
    ['eval-1', 'eval-2']
  );
  assert.equal(storage['laclave_unit4_flappy_record'], '17');
  console.log('✅ Los historiales por fecha se sincronizan y fusionan');

  // Comprar en la tienda baja el saldo, no el nivel
  const buyer = { ...INITIAL_USER_STATS, xp: 230, lives: 1 };
  const bought = applyLifePurchase(buyer).updatedStats;
  assert.equal(bought.xp, 180);
  assert.equal(calculateLevelFromXP(getLifetimeXp(bought)).level, calculateLevelFromXP(230).level);
  console.log('✅ Gastar XP no baja el nivel');

  // El protector cubre un solo día de ausencia
  const daysAgo = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  for (const [ago, expected, left] of [[2, 6, '0'], [3, 1, '1']] as const) {
    mockLocalStorage.clear();
    mockLocalStorage.setItem('laclave_streak_claimed_date', daysAgo(ago));
    mockLocalStorage.setItem('laclave_streak_freezes', '1');
    assert.equal(claimDailyStreakAtomic(5).newStreak, expected);
    assert.equal(storage['laclave_streak_freezes'], left);
  }
  console.log('✅ El protector de racha cubre exactamente un día');

  // 1. El payload incluye afinador, contadores y la fecha de racha (también la clave antigua)
  mockLocalStorage.clear();
  mockLocalStorage.setItem('laclave_tuner_progress_v2', JSON.stringify({ Fácil: { 1: 3 } }));
  mockLocalStorage.setItem('laclave_notes_tuned_total', '12');
  mockLocalStorage.setItem('laclave_last_streak_date', '2026-12-20');
  const snapshot = collectSyncedLocalProgress();
  assert.equal(snapshot['laclave_tuner_progress_v2'], JSON.stringify({ Fácil: { 1: 3 } }));
  assert.equal(snapshot['laclave_notes_tuned_total'], '12');
  assert.equal(snapshot['laclave_streak_claimed_date'], '2026-12-20');
  assert.equal(snapshot['laclave_karaoke_completed_count'], undefined, 'Claves ausentes no viajan');
  console.log('✅ collectSyncedLocalProgress arma el payload local');

  // 2. Dispositivo nuevo o tras cerrar sesión: se restaura todo desde la nube
  mockLocalStorage.clear();
  const restored = mergeSyncedLocalProgress({
    laclave_tuner_progress_v2: JSON.stringify({ Calentamiento: {}, Fácil: { 1: 3, 2: 2 }, Medio: { 1: 1 } }),
    laclave_notes_tuned_total: '40',
    laclave_stability_max_sec: '7.5',
    laclave_streak_claimed_date: yesterday,
  });
  assert.equal(restored, true);
  // Las dificultades vacías no se crean: los lectores (useAfinadorLevels, badgeHelper) usan `|| {}`
  assert.deepEqual(JSON.parse(mockLocalStorage.getItem('laclave_tuner_progress_v2')!), {
    Fácil: { 1: 3, 2: 2 },
    Medio: { 1: 1 },
  });
  assert.equal(mockLocalStorage.getItem('laclave_notes_tuned_total'), '40');
  assert.equal(mockLocalStorage.getItem('laclave_stability_max_sec'), '7.5');
  assert.equal(mockLocalStorage.getItem('laclave_streak_claimed_date'), yesterday);
  assert.equal(mockLocalStorage.getItem('laclave_last_streak_date'), yesterday);

  // PS2: con la fecha de ayer restaurada, reclamar hoy continúa la racha en vez de volver a 1
  const claim = claimDailyStreakAtomic(9);
  assert.equal(claim.updated, true);
  assert.equal(claim.newStreak, 10, 'La racha restaurada debe continuar (+1), no reiniciarse a 1');
  console.log('✅ mergeSyncedLocalProgress restaura afinador, contadores y racha en un dispositivo vacío');

  // 3. La fusión nunca retrocede: mejores estrellas, contador mayor y fecha más reciente
  mockLocalStorage.clear();
  mockLocalStorage.setItem('laclave_tuner_progress_v2', JSON.stringify({ Fácil: { 1: 3 }, Medio: {} }));
  mockLocalStorage.setItem('laclave_notes_tuned_total', '90');
  mockLocalStorage.setItem('laclave_streak_claimed_date', today);
  const mergedChanged = mergeSyncedLocalProgress({
    laclave_tuner_progress_v2: JSON.stringify({ Fácil: { 1: 1, 3: 2 }, Medio: { 2: 0 } }),
    laclave_notes_tuned_total: '50',
    laclave_streak_claimed_date: yesterday,
  });
  assert.equal(mergedChanged, true, 'El nivel 3 de Fácil llega desde la nube');
  const mergedTuner = JSON.parse(mockLocalStorage.getItem('laclave_tuner_progress_v2')!);
  assert.equal(mergedTuner['Fácil']['1'], 3, 'Conserva las mejores estrellas locales');
  assert.equal(mergedTuner['Fácil']['3'], 2, 'Agrega el nivel ganado en otro dispositivo');
  assert.equal(mergedTuner['Medio']['2'], undefined, 'Ignora entradas de 0 estrellas');
  assert.equal(mockLocalStorage.getItem('laclave_notes_tuned_total'), '90', 'No baja un contador');
  assert.equal(mockLocalStorage.getItem('laclave_streak_claimed_date'), today, 'No retrocede la fecha de racha');
  console.log('✅ mergeSyncedLocalProgress nunca retrocede el progreso local');

  // 3b. Sin adoptar la racha de la nube (cambios locales pendientes), la fecha de racha local no se toca
  mockLocalStorage.clear();
  mockLocalStorage.setItem('laclave_streak_claimed_date', '2026-12-01');
  const streakUntouched = mergeSyncedLocalProgress(
    { laclave_streak_claimed_date: yesterday, laclave_karaoke_completed_count: '3' },
    { includeStreakDate: false }
  );
  assert.equal(streakUntouched, true, 'Los contadores sí se fusionan');
  assert.equal(mockLocalStorage.getItem('laclave_karaoke_completed_count'), '3');
  assert.equal(mockLocalStorage.getItem('laclave_streak_claimed_date'), '2026-12-01', 'La fecha queda pareada con la racha local');
  console.log('✅ La fecha de racha solo se restaura junto con la racha de la nube');

  // 4. Datos ausentes, inválidos o con fecha futura no cambian nada
  mockLocalStorage.clear();
  assert.equal(mergeSyncedLocalProgress(undefined), false);
  assert.equal(mergeSyncedLocalProgress(['x']), false);
  assert.equal(
    mergeSyncedLocalProgress({
      laclave_notes_tuned_total: 'abc',
      laclave_streak_claimed_date: '2999-01-01',
      laclave_tuner_progress_v2: '{json roto',
    }),
    false
  );
  assert.equal(mockLocalStorage.getItem('laclave_streak_claimed_date'), null);
  assert.equal(mockLocalStorage.getItem('laclave_notes_tuned_total'), null);
  console.log('✅ mergeSyncedLocalProgress ignora datos inválidos y fechas futuras');

  // 5. PS4: una insignia ganada no se vuelve a bloquear aunque baje la racha
  mockLocalStorage.clear();
  const withStreak7 = { ...INITIAL_USER_STATS, streak: 7 };
  const firstEval = evaluateBadges(withStreak7);
  const week = firstEval.find((b) => b.id === 'badge_14');
  assert.equal(week?.unlocked, true, 'Racha de 7 días desbloquea badge_14');
  const afterReset = evaluateBadges({ ...withStreak7, streak: 1, badges: firstEval });
  const weekAfter = afterReset.find((b) => b.id === 'badge_14');
  assert.equal(weekAfter?.unlocked, true, 'badge_14 sigue desbloqueada tras perder la racha');
  assert.equal(weekAfter?.unlockedAt, week?.unlockedAt, 'Conserva la fecha original de desbloqueo');
  assert.equal(weekAfter?.progress, weekAfter?.maxProgress, 'Una insignia ganada se muestra completa');
  const fortnightAfter = afterReset.find((b) => b.id === 'badge_15');
  assert.equal(fortnightAfter?.unlocked, false, 'Una insignia nunca ganada sigue bloqueada');
  assert.equal(fortnightAfter?.progress, 1, 'Y refleja el progreso real');
  console.log('✅ evaluateBadges mantiene las insignias ya desbloqueadas');

  // 6. PS6: el cierre de sesión espera el envío pendiente (con tope) y bloquea sincronizaciones posteriores
  const unregisterHanging = registerProgressFlusher(() => new Promise<void>(() => {}));
  const startedAt = Date.now();
  assert.equal(await flushProgressBeforeLogout(50), false, 'Sin confirmación de la nube no se debe borrar lo local');
  assert.ok(Date.now() - startedAt < 2000, 'Un envío colgado no bloquea el cierre de sesión');
  assert.equal(isAccountSyncBlocked(), true, 'Tras vaciar, no se permiten más sincronizaciones');
  unregisterHanging();

  let flushed = false;
  const unregister = registerProgressFlusher(async () => {
    flushed = true;
    return true;
  });
  assert.equal(await flushProgressBeforeLogout(1000), true, 'La nube confirmó: ya se puede borrar lo local');
  assert.equal(flushed, true, 'El envío pendiente se ejecuta antes de borrar lo local');
  unregister();
  resumeAccountSync();
  assert.equal(isAccountSyncBlocked(), false, 'Si el cierre de sesión falla, la página vuelve a sincronizar');
  console.log('✅ flushProgressBeforeLogout envía lo pendiente y bloquea sincronizaciones');

  console.log('🎉 ALL account progress sync tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
