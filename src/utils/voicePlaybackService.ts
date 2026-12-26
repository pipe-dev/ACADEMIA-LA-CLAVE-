'use client';

import { audioService } from './audioService';
import { isMicActiveGlobal, subscribeMicActive } from './micEvents';
import {
  NoteInfo,
  ChromaticNoteButtonInfo,
  SolfegeButtonInfo,
  noteStrings,
  americanNoteStrings,
  VOCAL_AUDIO_LIMITS,
  generateUserNotePool,
  getComfortableChromaticNotes,
  getChromaticNoteByMidi,
  getComfortableSolfegeNotes,
  getStoredVoiceGender,
} from './vocalNotePool';
export {
  VOCAL_AUDIO_LIMITS,
  generateUserNotePool,
  getComfortableChromaticNotes,
  getChromaticNoteByMidi,
  getComfortableSolfegeNotes,
  noteStrings,
  americanNoteStrings,
};
export type {
  NoteInfo,
  ChromaticNoteButtonInfo,
  SolfegeButtonInfo,
};
export * from './vocalNotePool';

export class VoicePlaybackService {
  private static instance: VoicePlaybackService;
  private bufferCache: Map<string, AudioBuffer> = new Map();
  private lastAudioContext: AudioContext | null = null;
  private clapNoiseBuffer: AudioBuffer | null = null;
  private clapSampleRate = 0;
  private currentBufferSource: AudioBufferSourceNode | null = null;
  private currentGainNode: GainNode | null = null;
  private preloadingPromise: Promise<void> | null = null;
  private currentPlayRequestId: number = 0;
  private rhythmCtx: AudioContext | null = null;
  private rhythmReleaseTimer: ReturnType<typeof setTimeout> | null = null;

  private constructor() {
    if (typeof window !== 'undefined') {
      subscribeMicActive((active) => {
        this.handleMicStateChange(active);
      });
      window.addEventListener('laclave_mic_active', (e: Event) => {
        const customEvent = e as CustomEvent<{ active: boolean }>;
        this.handleMicStateChange(!!customEvent.detail?.active);
      });
    }
  }

  private handleMicStateChange(active: boolean): void {
    const ctx = this.getAudioContext();
    if (!ctx || !this.currentGainNode) return;
    const isHeadphones = audioService.isUsingHeadphones();
    const targetGain = isHeadphones ? 1.0 : (active ? 3.0 : 2.0);
    try {
      this.currentGainNode.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.02);
    } catch {}
  }

  public static getInstance(): VoicePlaybackService {
    if (!VoicePlaybackService.instance) {
      VoicePlaybackService.instance = new VoicePlaybackService();
    }
    return VoicePlaybackService.instance;
  }

  public getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    return audioService.getAudioContext();
  }

  /**
   * Salida de baja latencia para la percusión. La general usa 'playback', con un búfer grande pensado para música:
   * en teléfonos modestos el golpe se oía bastante después del toque. Si aún no arranca, se usa la general.
   */
  public getRhythmContext(): AudioContext | null {
    const ctx = this.rhythmCtx;
    if (ctx?.state === 'running') return ctx;
    if (ctx && ctx.state !== 'closed') ctx.resume().catch(() => {});
    return this.getAudioContext();
  }

  /** Terminado el ritmo se suspende; con margen, porque la ronda siguiente del examen lo vuelve a pedir */
  public releaseRhythmContext(): void {
    if (this.rhythmReleaseTimer) clearTimeout(this.rhythmReleaseTimer);
    this.rhythmReleaseTimer = setTimeout(() => {
      this.rhythmReleaseTimer = null;
      if (this.rhythmCtx?.state === 'running') this.rhythmCtx.suspend().catch(() => {});
    }, 3000);
  }

  /** Vibra cuando suena el golpe, no cuando se programa */
  private vibrateAt(ms: number, ctx: AudioContext, time: number): void {
    if (typeof navigator === 'undefined' || !navigator.vibrate) return;
    const vibrate = () => {
      try { navigator.vibrate(ms); } catch {}
    };
    const wait = (time - ctx.currentTime) * 1000;
    if (wait > 15) setTimeout(vibrate, wait);
    else vibrate();
  }

  public clearCache(): void {
    this.bufferCache.clear();
    this.clapNoiseBuffer = null;
    this.clapSampleRate = 0;
  }

  public stopActiveSound(): void {
    // Una nota que aún se está cargando tampoco debe sonar después de detenerla
    this.currentPlayRequestId++;
    audioService.stopFrequency();
    const ctx = this.getAudioContext();
    if (this.currentGainNode && ctx) {
      try {
        const now = ctx.currentTime;
        this.currentGainNode.gain.cancelScheduledValues(now);
        this.currentGainNode.gain.setValueAtTime(this.currentGainNode.gain.value, now);
        this.currentGainNode.gain.linearRampToValueAtTime(0.0001, now + 0.03);
      } catch {}
    }
    if (this.currentBufferSource) {
      try {
        const src = this.currentBufferSource;
        const now = ctx ? ctx.currentTime : 0;
        src.stop(now + 0.035);
        setTimeout(() => {
          try { src.disconnect(); } catch {}
        }, 40);
      } catch {}
      this.currentBufferSource = null;
    }
    this.currentGainNode = null;
  }

  /**
   * Preload and decode chromatic audio files into browser memory
   */
  public async preloadNotes(gender: 'masculino' | 'femenino' = 'femenino'): Promise<void> {
    if (typeof window === 'undefined') return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    if (this.lastAudioContext && this.lastAudioContext !== ctx) {
      this.bufferCache.clear();
    }
    this.lastAudioContext = ctx;

    const keysToPreload = gender === 'masculino'
      ? [
          'C3', 'Cs3', 'D3', 'Ds3', 'E3', 'F3', 'Fs3', 'G3', 'Gs3', 'A3', 'As3', 'B3',
          'G2', 'Gs2', 'A2', 'As2', 'B2',
          'C4', 'Cs4', 'D4', 'Ds4', 'E4', 'F4', 'Fs4', 'G4', 'Gs4', 'A4', 'As4', 'B4'
        ]
      : [
          'C4', 'Cs4', 'D4', 'Ds4', 'E4', 'F4', 'Fs4', 'G4', 'Gs4', 'A4', 'As4', 'B4',
          'A3', 'As3', 'B3',
          'C5', 'Cs5', 'D5', 'Ds5', 'E5', 'F5', 'Fs5'
        ];

    const fetchPromises = keysToPreload.map(async key => {
      const audioKey = `${gender}_${key}`;
      if (this.bufferCache.has(audioKey)) return;
      try {
        const res = await fetch(`/sounds/${audioKey}.mp3`);
        if (res.ok) {
          const ab = await res.arrayBuffer();
          const decoded = await ctx.decodeAudioData(ab);
          this.bufferCache.set(audioKey, decoded);
        }
      } catch {
        // Ignored for non-essential octave edges
      }
    });

    this.preloadingPromise = Promise.all(fetchPromises).then(() => {});
    await this.preloadingPromise;
  }

  /**
   * Plays a note using real human voice recordings (/sounds/{gender}_{Note}.mp3)
   * with crystal-clear Web Audio Buffer playback and safe pitch-shifting.
   * If pitch shifting exceeds +/- 3 semitones (which causes demonic/chipmunk formant distortion),
   * it falls back to a clean synthesizer tone so reference notes always sound pristine.
   */
  public async playVoiceNote(
    note: { name?: string; midi?: number; frequency: number; octave?: number },
    gender?: 'masculino' | 'femenino',
    duration = 2.0
  ): Promise<void> {
    if (typeof window === 'undefined') return;

    // Pausar de inmediato la escucha del micrófono por 2 segundos para evitar que
    // el micrófono capture la nota de prueba desde los altavoces del celular y la califique como cantada
    audioService.pauseMicrophoneForPlayback(2000);

    // 1. Detener de inmediato cualquier nota anterior
    this.stopActiveSound();

    // Token de cancelación único por pulsación
    const requestId = ++this.currentPlayRequestId;

    let ctx = this.getAudioContext();
    if (!ctx) return;

    if (this.lastAudioContext && this.lastAudioContext !== ctx) {
      this.bufferCache.clear();
    }
    this.lastAudioContext = ctx;

    // 2. Si el contexto no está corriendo (suspended o interrupted), esperar al resume sin bloquear notas posteriores
    if (ctx.state !== 'running' && ctx.state !== 'closed') {
      try {
        await ctx.resume();
      } catch {}
      // Descartar si el usuario pulsó otra tecla mientras el hardware despertaba
      if (requestId !== this.currentPlayRequestId) return;
    }

    // Determine target gender: prefer explicitly provided gender, otherwise localStorage
    const activeGender: 'masculino' | 'femenino' = gender || getStoredVoiceGender('femenino');

    const safeFreq = note.frequency > 20 ? note.frequency : 440;
    const midi = note.midi ?? Math.round(12 * Math.log2(safeFreq / 440) + 69);

    // Guard: si la nota está fuera de las grabaciones físicas reales, reproducir tono sintético limpio
    const limits = VOCAL_AUDIO_LIMITS[activeGender];
    if (midi < limits.minMidi || midi > limits.maxMidi) {
      if (requestId !== this.currentPlayRequestId) return;
      audioService.pauseMicrophoneForPlayback(2000);
      audioService.playFrequency(note.frequency, duration);
      return;
    }

    const octave = note.octave ?? (Math.floor(midi / 12) - 1);
    const noteClassIdx = ((midi % 12) + 12) % 12;
    const americanName = americanNoteStrings[noteClassIdx];
    const americanFullName = `${americanName}${octave}`;
    const fileName = americanFullName.replace('#', 's');
    const audioKey = `${activeGender}_${fileName}`;
    const filePath = `/sounds/${audioKey}.mp3`;

    let buffer = this.bufferCache.get(audioKey);
    const playbackRate = 1.0;

    // 3. Cargar archivo si no estaba en caché descartando notas obsoletas en cada paso
    if (!buffer) {
      try {
        const res = await fetch(filePath);
        if (requestId !== this.currentPlayRequestId) return;
        if (res.ok) {
          const ab = await res.arrayBuffer();
          if (requestId !== this.currentPlayRequestId) return;
          buffer = await ctx.decodeAudioData(ab);
          if (requestId !== this.currentPlayRequestId) return;
          this.bufferCache.set(audioKey, buffer);
        }
      } catch (err) {
        // Fallback al sintetizador
      }
    }

    // Verificación final del token de solicitud
    if (requestId !== this.currentPlayRequestId) return;

    // 3. Play audio buffer with dynamics compressor and powerful gain envelope
    if (buffer) {
      try {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.playbackRate.setValueAtTime(playbackRate, ctx.currentTime);

        // Auto-Compensación de Volumen cuando el Micrófono está Activo (Modo directo 1.0 con audífonos / 2.5 sin mic / 3.0 con mic a 3x para combatir ducking)
        const isHeadphones = audioService.isUsingHeadphones();
        const isMicActive = audioService.isMicActive() || audioService.isMicListening() || isMicActiveGlobal();
        const baseGain = isHeadphones ? 1.0 : (isMicActive ? 3.0 : 2.5);

        // Limitador de estudio transparente en -0.5 dB (audífonos/modo directo) o -0.1 dB (altavoces)
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(isHeadphones ? -0.5 : -0.1, ctx.currentTime);
        compressor.knee.setValueAtTime(3, ctx.currentTime);
        compressor.ratio.setValueAtTime(16, ctx.currentTime);
        compressor.attack.setValueAtTime(0.002, ctx.currentTime);
        compressor.release.setValueAtTime(0.1, ctx.currentTime);

        const gainNode = ctx.createGain();
        gainNode.gain.setValueAtTime(baseGain, ctx.currentTime);

        const playDur = Math.min(buffer.duration / playbackRate, duration);
        gainNode.gain.setValueAtTime(baseGain, ctx.currentTime + Math.max(0, playDur - 0.15));
        gainNode.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + playDur);

        source.connect(gainNode);
        gainNode.connect(compressor);
        compressor.connect(ctx.destination);

        this.currentBufferSource = source;
        this.currentGainNode = gainNode;

        source.onended = () => {
          if (this.currentBufferSource === source) {
            this.currentBufferSource = null;
            this.currentGainNode = null;
          }
        };

        audioService.pauseMicrophoneForPlayback(2000);
        source.start(0);
        source.stop(ctx.currentTime + playDur);
        return;
      } catch (err) {
        console.warn('[VoicePlayback] Error starting audio buffer playback:', err);
        // Si el buffer quedó corrupto o atado a un contexto antiguo, descartarlo de la caché
        this.bufferCache.delete(audioKey);
      }
    }

    // 4. Clean synthesizer fallback for extreme ranges (never distorts, pristine pitch reference)
    audioService.pauseMicrophoneForPlayback(2000);
    audioService.playFrequency(note.frequency, duration);
  }

  private getOrCreateClapBuffer(ctx: AudioContext): AudioBuffer {
    if (this.clapNoiseBuffer && this.clapSampleRate === ctx.sampleRate) {
      return this.clapNoiseBuffer;
    }
    const bufferSize = Math.max(1, Math.floor(ctx.sampleRate * 0.15));
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.25));
    }
    this.clapNoiseBuffer = buffer;
    this.clapSampleRate = ctx.sampleRate;
    return buffer;
  }

  public warmupRhythmPercussion(): void {
    if (this.rhythmReleaseTimer) {
      clearTimeout(this.rhythmReleaseTimer);
      this.rhythmReleaseTimer = null;
    }
    if (typeof window !== 'undefined' && (!this.rhythmCtx || this.rhythmCtx.state === 'closed')) {
      try {
        this.rhythmCtx = new AudioContext({ latencyHint: 'interactive' });
      } catch {
        this.rhythmCtx = null;
      }
    }
    const ctx = this.getRhythmContext();
    if (!ctx) return;
    if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {});
    this.getOrCreateClapBuffer(ctx);
  }

  /**
   * Percussion & Rhythm audio helpers
   */
  public playKick(time?: number): void {
    const ctx = this.getRhythmContext();
    if (!ctx) return;
    if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {});
    const t = time ?? ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, t);
    osc.frequency.exponentialRampToValueAtTime(0.01, t + 0.12);

    gain.gain.setValueAtTime(1.5, t);
    gain.gain.exponentialRampToValueAtTime(0.01, t + 0.12);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };

    osc.start(t);
    osc.stop(t + 0.12);

    this.vibrateAt(50, ctx, t);
  }

  public playClap(time?: number): void {
    const ctx = this.getRhythmContext();
    if (!ctx) return;
    if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {});
    const t = time ?? ctx.currentTime;

    const noise = ctx.createBufferSource();
    noise.buffer = this.getOrCreateClapBuffer(ctx);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1200, t);
    filter.Q.setValueAtTime(1.2, t);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(1.2, t);
    gain.gain.exponentialRampToValueAtTime(0.01, t + 0.15);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.onended = () => {
      noise.disconnect();
      filter.disconnect();
      gain.disconnect();
    };

    noise.start(t);
    noise.stop(t + 0.15);

    this.vibrateAt(30, ctx, t);
  }

  public playMetronomeTick(time?: number): void {
    const ctx = this.getRhythmContext();
    if (!ctx) return;
    if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {});
    const t = time ?? ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'square';
    osc.frequency.setValueAtTime(1000, t);

    gain.gain.setValueAtTime(0.12, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.04);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };

    osc.start(t);
    osc.stop(t + 0.04);
  }

  public playCompletionChime(): void {
    const ctx = this.getAudioContext();
    if (!ctx) return;
    if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {});
    const t = ctx.currentTime;

    const notes = [1046.5, 1318.51]; // C6, E6
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.setValueAtTime(freq, t + i * 0.08);
      gain.gain.setValueAtTime(0.2, t + i * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.08 + 0.4);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t + i * 0.08);
      osc.stop(t + i * 0.08 + 0.4);
    });
  }
}

export const voicePlayback = VoicePlaybackService.getInstance();
