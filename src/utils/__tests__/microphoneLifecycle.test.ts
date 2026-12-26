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

let micSample = 0;
const param = () => ({ value: 0, setValueAtTime() {} });
const audioNode = () => ({
  connect: (next: unknown) => next,
  disconnect() {},
  gain: param(),
  frequency: param(),
  Q: param(),
  fftSize: 2048,
  getFloatTimeDomainData: (buf: Float32Array) => void buf.fill(micSample),
});
class FakeAudioContext {
  state = 'running';
  currentTime = 0;
  sampleRate = 44100;
  destination = {};
  async resume() {}
  async suspend() {}
  async close() {
    this.state = 'closed';
  }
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
let frame: (() => void) | null = null;
define('requestAnimationFrame', (fn: () => void) => ((frame = fn), 1));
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

  // 7. Cada escucha usa un contexto de audio nuevo: el suspendido podía quedarse mudo hasta reiniciar la app
  const open = async () => {
    const ok = audioService.startMicrophone(() => {});
    const granted = await grant();
    assert.equal(await ok, true);
    return granted;
  };
  await open();
  const firstCtx = (audioService as any).micCtx;
  audioService.stopMicrophone();
  stream = await open();
  assert.notEqual((audioService as any).micCtx, firstCtx);
  assert.equal(firstCtx.state, 'closed');

  // 8. Micrófono abierto pero mudo: se vuelve a pedir solo, como mucho dos veces, y con señal no se toca
  const realNow = performance.now;
  let clock = realNow.call(performance);
  performance.now = () => clock;
  const listen = async (ms: number) => {
    for (let t = 0; t < ms; t += 50) {
      clock += 50;
      frame?.();
    }
    await flush();
  };
  micSample = 0.01;
  await listen(6000);
  assert.equal(requests.length, 0);
  micSample = 0;
  await listen(3000);
  assert.equal(requests.length, 1, 'sin señal debe pedir el micrófono otra vez');
  assert.equal(stream.active, false);
  await grant();
  assert.equal(isMicActiveGlobal(), true, 'la pantalla no debe ver un corte');
  await listen(3000);
  await grant();
  await listen(9000);
  assert.equal(requests.length, 0, 'no insiste sin fin');
  audioService.stopMicrophone();
  performance.now = realNow;

  // 9. Una voz grave y suave (casi sin armónicos) se lee en su nota, no como un agudo de ~1200 Hz
  for (const sampleRate of [44100, 48000]) {
    for (const hz of [98, 110, 123.47, 220, 440, 1046.5]) {
      const wave = Float32Array.from({ length: 2048 }, (_, i) => 0.25 * Math.sin((2 * Math.PI * hz * i) / sampleRate));
      const read = (audioService as any).autoCorrelate(wave, sampleRate);
      assert.ok(Math.abs(1200 * Math.log2(read / hz)) < 40, `${hz} Hz leído como ${read}`);
    }
  }

  // 10. Karaoke: contexto nuevo en cada canción, el mismo si continúa una grabación, y nunca se queda esperando
  audioService.stopMicrophone();
  const usedCtx = await audioService.openMicAnalysisContext(false);
  assert.equal(await audioService.openMicAnalysisContext(true), usedCtx, 'la grabación en pausa sigue en su contexto');
  assert.notEqual(await audioService.openMicAnalysisContext(false), usedCtx, 'una canción nueva estrena contexto');
  assert.equal((usedCtx as any).state, 'closed');
  const stuckCtx = (audioService as any).micCtx;
  stuckCtx.state = 'suspended';
  stuckCtx.resume = () => new Promise(() => {});
  assert.equal(await audioService.openMicAnalysisContext(true), stuckCtx, 'un resume() que no responde no congela la carga');

  console.log('✅ microphone lifecycle: all tests passed');
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
