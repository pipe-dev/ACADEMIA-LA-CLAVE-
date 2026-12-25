import assert from 'node:assert/strict';

// Ciclo de vida del micrófono con el audioService real y un navegador simulado.
console.log('--- Running microphone lifecycle tests ---');

const define = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

class FakeTrack extends EventTarget {
  readyState = 'live';
  enabled = true;
  label = 'mic';
  stop() {
    this.readyState = 'ended';
  }
  getSettings() {
    return {};
  }
  /** El sistema operativo corta el micrófono (bloqueo de pantalla, llamada) */
  killBySystem() {
    this.readyState = 'ended';
    this.dispatchEvent(new Event('ended'));
  }
}
class FakeStream {
  tracks = [new FakeTrack()];
  get active() {
    return this.tracks.some((t) => t.readyState === 'live');
  }
  getTracks() {
    return this.tracks;
  }
  getAudioTracks() {
    return this.tracks;
  }
}

const param = () => ({ value: 0, setValueAtTime() {} });
const audioNode = () => ({
  connect: (next: unknown) => next,
  disconnect() {},
  gain: param(),
  frequency: param(),
  Q: param(),
  fftSize: 2048,
  getFloatTimeDomainData() {},
});
class FakeAudioContext {
  state = 'running';
  currentTime = 0;
  sampleRate = 44100;
  destination = {};
  async resume() {}
  async suspend() {}
  createAnalyser = audioNode;
  createBiquadFilter = audioNode;
  createGain = audioNode;
  createDynamicsCompressor = audioNode;
  createMediaStreamSource = audioNode;
}

const requests: { resolve: (s: FakeStream) => void; reject: (e: Error) => void }[] = [];
const streams: FakeStream[] = [];
const storage = new Map<string, string>();
const win = Object.assign(new EventTarget(), { AudioContext: FakeAudioContext });
const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
define('window', win);
define('document', doc);
define('AudioContext', FakeAudioContext);
define('localStorage', {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
});
define('requestAnimationFrame', () => 1);
define('cancelAnimationFrame', () => {});
define('navigator', {
  userAgent: 'test',
  mediaDevices: Object.assign(new EventTarget(), {
    enumerateDevices: async () => [],
    getUserMedia: () => new Promise((resolve, reject) => requests.push({ resolve: resolve as any, reject })),
  }),
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 5));
const grant = async () => {
  await flush();
  const stream = new FakeStream();
  streams.push(stream);
  requests.shift()!.resolve(stream);
  await flush();
  return stream;
};
const setVisibility = async (state: string) => {
  doc.visibilityState = state;
  doc.dispatchEvent(new Event('visibilitychange'));
  await flush();
};

async function run() {
  const { audioService } = await import('../audioService');
  const { isMicActiveGlobal } = await import('../micEvents');

  // 1. Salir mientras el permiso sigue en pantalla no deja el micrófono encendido
  let started = audioService.startMicrophone(() => {});
  await flush();
  audioService.stopMicrophone();
  let stream = await grant();
  assert.equal(await started, false);
  assert.equal(stream.active, false, 'el micrófono concedido tarde debe cerrarse');
  assert.equal(audioService.isMicActive(), false);
  assert.equal(audioService.lastMicError, 'cancelled');
  assert.equal(isMicActiveGlobal(), false);

  // 2. Lo mismo con la pre-activación del karaoke
  const acquired = audioService.acquireMicrophoneStream('karaoke').then(() => 'ok', (e) => e.name);
  await flush();
  audioService.stopMicrophone(true);
  stream = await grant();
  assert.equal(await acquired, 'AbortError');
  assert.equal(stream.active, false);

  // 3. Detener y volver a empezar durante el permiso: gana el segundo arranque
  const first = audioService.startMicrophone(() => {});
  await flush();
  audioService.stopMicrophone();
  const second = audioService.startMicrophone(() => {});
  stream = await grant();
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.equal(stream.active, true);
  assert.equal(isMicActiveGlobal(), true);

  // 4. Bloquear el teléfono corta el micrófono: al volver se readquiere
  await setVisibility('hidden');
  stream.tracks[0].killBySystem();
  await setVisibility('visible');
  assert.equal(requests.length, 1, 'debe pedir el micrófono otra vez');
  stream = await grant();
  assert.equal(audioService.hasLiveMicrophoneStream(), true);

  // 5. Tras esa reanudación, una sola parada basta para que el resto de la app lo vea apagado
  audioService.stopMicrophone();
  assert.equal(isMicActiveGlobal(), false);
  assert.equal(stream.active, false);

  // 6. Permiso denegado: se informa el motivo y no queda nada activo
  started = audioService.startMicrophone(() => {});
  await flush();
  requests.shift()!.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
  assert.equal(await started, false);
  assert.equal(audioService.lastMicError, 'denied');
  assert.equal(audioService.isMicActive(), false);

  console.log('✅ microphone lifecycle: all tests passed');
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
