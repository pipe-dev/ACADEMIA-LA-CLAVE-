import { audioService } from '@/utils/audioService';
import { subscribeMicActive, isMicActiveGlobal } from '@/utils/micEvents';
import { useState, useRef, useEffect, useCallback } from 'react';

/**
 * Hook DSP Tri-Banda de Alto Rendimiento para Cancelación Vocal y Preservación de Ritmo
 * 
 * Arquitectura DSP restaurada fielmente de v1.0.53 (Cero Respaldo):
 * 1. Banda de Graves (< 200 Hz): Bombo y bajo eléctrico sumados a mono con fase 100% positiva
 *    (Linkwitz-Riley 24 dB/octava a 200 Hz, Q = 0.707).
 *    Inmune a la cancelación de fase; máxima pegada rítmica en la batería y bajo sin pérdida de cuerpo.
 * 2. Banda Vocal Media (200 Hz – 6.500 Hz):
 *    - Mid (0.5 * (L + R)): Voz frontal seca, atenuada a 0.0x en modo Karaoke (0% de voz).
 *    - Side (0.5 * (L - R)): Estéreo y ambiente instrumental.
 *      * Salida Side Estéreo Limpia sin retardo Haas: Canal L (+Side), Canal R (-Side invertido).
 *        La voz central (V) se anula por resta de fase exacta (V - V = 0) en ambos canales.
 *      * Filtro dinámico de reverberación (v1.0.41): Atenuación suave de máx -2.5 dB en 1.800 Hz (Q = 0.707)
 *        para no vaciar el cuerpo instrumental ni generar timbre hueco o filtrado.
 * 3. Banda de Agudos y Brillo (> 6.500 Hz): Platillos, hi-hats y aire estéreo preservados al 100%
 *    (highpass estéreo a 6.500 Hz, Q = 0.707).
 * 4. Masterización Transparente: Makeup Gain dinámico suave (+1.6 dB máx), compresor y limitador brickwall
 *    en -0.1 dB sin filtros de coloración EQ (sin presenceFilter ni presenceLowShelf).
 * 5. Nivelación Limpia de Volumen: Modo directo 1.0x plano con audífonos/Bluetooth (A2DP); ganancia base de 0.75 sin micrófono y 1.85 con micrófono en altavoces móviles.
 * 6. AudioContext de Reproducción Aislado: latencyHint: 'playback' dedicado exclusivamente a la música.
 */
export function useVocalRemover(initialVideoId?: string) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isFinished, setIsFinished] = useState(false);
  
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const primedAudioRef = useRef<HTMLAudioElement | null>(null);
  const loadSeqRef = useRef<number>(0);
  const mediaElementSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const isUserPausedRef = useRef<boolean>(true);
  const isFinishedRef = useRef<boolean>(false);
  const wantsAutoPlayRef = useRef<boolean>(false);

  // ─── Nodos DSP Tri-Banda (v1.0.41) ───
  const splitterRef = useRef<ChannelSplitterNode | null>(null);

  // 1. Graves (< 200 Hz)
  const bassGainRef = useRef<GainNode | null>(null);
  const bassSub80ShelfRef = useRef<BiquadFilterNode | null>(null);
  const bassSubsonicCutRef = useRef<BiquadFilterNode | null>(null);

  // 2. Medios (200 Hz - 6.500 Hz)
  const midCenterGainRef = useRef<GainNode | null>(null);
  const sideReverbNotchRef = useRef<BiquadFilterNode | null>(null);
  const sideBusGainRef = useRef<GainNode | null>(null);
  const sideInvertRRef = useRef<GainNode | null>(null);

  // 4. Masterización
  const makeupGainRef = useRef<GainNode | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const trackOutputGainRef = useRef<GainNode | null>(null);

  // Analizador para medir la energía en tiempo real de la pista (Anti-Acople Bleed Gate)
  const backingAnalyserRef = useRef<AnalyserNode | null>(null);
  const backingTimeDomainRef = useRef<Float32Array | null>(null);

  // Niveles guardados
  const vocalLevelRef = useRef<number>(0);
  const drumBoostRef = useRef<number>(1.0); // 1.0 = ganancia unitaria limpia y balanceada
  const userMasterVolumeRef = useRef<number>(1.0); // Factor 0.0..1.0 ajustado manualmente por el usuario

  const updateMix = useCallback((vocalLvl: number, drumBoostLvl: number) => {
    const clampedVocal = Math.max(0, Math.min(1, vocalLvl));
    const clampedDrum = Math.max(0.5, Math.min(2.5, drumBoostLvl));
    vocalLevelRef.current = clampedVocal;
    drumBoostRef.current = clampedDrum;

    const ctx = audioContextRef.current;
    const now = ctx ? ctx.currentTime : 0;
    const suppression = 1.0 - clampedVocal; // 0 = voz original, 1 = karaoke total

    // 1. Ganancia del canal central Mid (Voz seca frontal)
    // A 0% se silencia por completo (0.0x); de 1% a 100% sigue curva perceptual exponencial
    if (midCenterGainRef.current) {
      const targetMidGain = clampedVocal === 0 ? 0 : Math.pow(clampedVocal, 1.8) * 0.985 + 0.015;
      if (ctx) midCenterGainRef.current.gain.setTargetAtTime(targetMidGain, now, 0.02);
      else midCenterGainRef.current.gain.value = targetMidGain;
    }

    // 2. Filtro dinámico de reverberación lateral (v1.0.41)
    // Atenuación suave de máx -2.5 dB en 1.800 Hz para no vaciar el cuerpo instrumental ni sonar filtrado
    if (sideReverbNotchRef.current) {
      let targetReverbGain = 0;
      if (clampedVocal < 0.5) {
        const factor = (0.5 - clampedVocal) / 0.5;
        targetReverbGain = -2.5 * factor;
      }
      if (ctx) sideReverbNotchRef.current.gain.setTargetAtTime(targetReverbGain, now, 0.02);
      else sideReverbNotchRef.current.gain.value = targetReverbGain;
    }

    // 3. Ganancia del canal lateral Side (Guitarras, teclados y ambiente estéreo)
    if (sideBusGainRef.current) {
      const targetSideGain = 1.0 + (0.25 * suppression);
      if (ctx) sideBusGainRef.current.gain.setTargetAtTime(targetSideGain, now, 0.02);
      else sideBusGainRef.current.gain.value = targetSideGain;
    }

    // 4. Pegada del bombo y bajo eléctrico (Graves mono < 200 Hz)
    // Preservar 100% de graves y pegada (0 dB de atenuación) para evitar que suene enlatado como llamada
    if (bassSub80ShelfRef.current) {
      const targetShelfGain = 0; // Respuesta de graves completa y cálida
      if (ctx) bassSub80ShelfRef.current.gain.setTargetAtTime(targetShelfGain, now, 0.02);
      else bassSub80ShelfRef.current.gain.value = targetShelfGain;
    }

    // Ganancia de graves desacoplada del makeup general para mantener un nivel neto estable (1.0x) sin clipping
    if (bassGainRef.current) {
      const targetMakeupFactor = 1.0 + (0.20 * suppression);
      const targetBass = clampedDrum / targetMakeupFactor;
      if (ctx) bassGainRef.current.gain.setTargetAtTime(targetBass, now, 0.02);
      else bassGainRef.current.gain.value = targetBass;
    }

    // 5. Compensador de ganancia adaptativo moderado (Makeup Gain)
    // Compensación suave (+1.6 dB máx) para los medios/estéreo instrumentales sin distorsión
    if (makeupGainRef.current) {
      const targetMakeup = 1.0 + (0.20 * suppression);
      if (ctx) makeupGainRef.current.gain.setTargetAtTime(targetMakeup, now, 0.02);
      else makeupGainRef.current.gain.value = targetMakeup;
    }
  }, []);

  const destroy = useCallback((preservePrimed: boolean = false) => {
    loadSeqRef.current++;
    isUserPausedRef.current = true;
    if (!preservePrimed && primedAudioRef.current) {
      try {
        primedAudioRef.current.pause();
        primedAudioRef.current.removeAttribute('src');
      } catch {}
      primedAudioRef.current = null;
    }
    if (mediaElementSourceRef.current) {
      try {
        mediaElementSourceRef.current.disconnect();
      } catch {}
      mediaElementSourceRef.current = null;
    }
    if (audioRef.current) {
      const oldAudio = audioRef.current;
      audioRef.current = null;
      oldAudio.onerror = null;
      oldAudio.onended = null;
      oldAudio.onpause = null;
      oldAudio.onplay = null;
      oldAudio.oncanplay = null;
      oldAudio.ontimeupdate = null;
      try {
        oldAudio.pause();
        oldAudio.removeAttribute('src');
        // Sin load() el navegador sigue descargando la canción anterior
        oldAudio.load();
      } catch {}
    }

    // Desconectar los nodos del grafo para liberar recursos sin cerrar el AudioContext singleton
    try {
      splitterRef.current?.disconnect();
      bassGainRef.current?.disconnect();
      bassSub80ShelfRef.current?.disconnect();
      bassSubsonicCutRef.current?.disconnect();
      midCenterGainRef.current?.disconnect();
      sideReverbNotchRef.current?.disconnect();
      sideBusGainRef.current?.disconnect();
      sideInvertRRef.current?.disconnect();
      makeupGainRef.current?.disconnect();
      compressorRef.current?.disconnect();
      masterGainRef.current?.disconnect();
      trackOutputGainRef.current?.disconnect();
      backingAnalyserRef.current?.disconnect();
    } catch {}

    splitterRef.current = null;
    bassGainRef.current = null;
    bassSub80ShelfRef.current = null;
    bassSubsonicCutRef.current = null;
    midCenterGainRef.current = null;
    sideReverbNotchRef.current = null;
    sideBusGainRef.current = null;
    sideInvertRRef.current = null;
    makeupGainRef.current = null;
    compressorRef.current = null;
    masterGainRef.current = null;
    trackOutputGainRef.current = null;
    backingAnalyserRef.current = null;
    audioContextRef.current = null;

    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'none';
        if (navigator.mediaSession.metadata) {
          navigator.mediaSession.metadata = null;
        }
      } catch {}
    }

    setIsPlaying(false);
    setIsReady(false);
    setCurrentTime(0);
    setDuration(0);
    setError(null);
    setIsFinished(false);
  }, []);

  const setVocalVolume = useCallback((volume: number) => {
    updateMix(volume, drumBoostRef.current);
  }, [updateMix]);

  const setDrumBoost = useCallback((boost: number) => {
    updateMix(vocalLevelRef.current, boost);
  }, [updateMix]);

  const setMasterVolume = useCallback((vol: number) => { // 0 a 100
    const normalizedVol = Math.max(0, Math.min(1, vol / 100));
    userMasterVolumeRef.current = normalizedVol;
    if (masterGainRef.current) {
      const isIos = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);
      const isHeadphones = audioService.isUsingHeadphones();
      const isMicActiveNow = audioService.isMicActive() || audioService.isMicListening() || isMicActiveGlobal();
      const baseScale = isIos ? 1.15 : 1.0;
      const boostMultiplier = 2.5;
      const micCompensation = isMicActiveNow ? boostMultiplier : 1.0;
      const targetGain = isHeadphones ? 1.0 : (baseScale * micCompensation);
      masterGainRef.current.gain.value = normalizedVol * targetGain;
    }
  }, []);

  // Pre-desbloqueo inmediato de audio en el primer toque del usuario (anti-bloqueo Autoplay en iOS/Android)
  const primeAudio = useCallback(() => {
    isUserPausedRef.current = false;
    isFinishedRef.current = false;

    // Desbloquear AudioContext y silent mode del sistema operativo
    audioService.unlockForMobileSilentMode();
    const ctx = audioService.getPlaybackContext();
    if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') {
      ctx.resume().catch(() => {});
    }

    if (typeof window === 'undefined') return;
    try {
      if (primedAudioRef.current) {
        try {
          primedAudioRef.current.pause();
          primedAudioRef.current.removeAttribute('src');
        } catch {}
      }
      const primed = new Audio();
      primed.preload = 'auto';
      primed.setAttribute('playsinline', 'true');
      primed.setAttribute('webkit-playsinline', 'true');
      primed.volume = 1.0;
      primed.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
      primed.play().catch(() => {});
      primedAudioRef.current = primed;
    } catch {}
  }, []);

  const initAudio = useCallback(async (
    videoIdToUse?: string,
    initialVocalLevel: number = 0,
    initialDrumBoost: number = 1.0,
    autoPlay: boolean = true,
    streamToken?: string
  ): Promise<boolean> => {
    const vid = videoIdToUse || initialVideoId;
    if (!vid) return false;

    const primed = primedAudioRef.current;
    primedAudioRef.current = null;

    destroy(true);
    const currentLoadSeq = ++loadSeqRef.current;
    isUserPausedRef.current = false;
    isFinishedRef.current = false;
    wantsAutoPlayRef.current = autoPlay;

    try {
      const fetchStreamToken = async (): Promise<string | undefined> => {
        try {
          const tokRes = await fetch(`/api/yt-audio?videoId=${encodeURIComponent(vid)}&mode=token`, {
            cache: 'no-store',
          });
          if (tokRes.ok) {
            const tokData = await tokRes.json().catch(() => null);
            if (tokData?.token) return String(tokData.token);
          }
        } catch {}
        return undefined;
      };

      let resolvedToken = streamToken;
      if (!resolvedToken) {
        resolvedToken = await fetchStreamToken();
      }

      if (loadSeqRef.current !== currentLoadSeq) {
        if (primed) {
          try {
            primed.pause();
            primed.removeAttribute('src');
          } catch {}
        }
        return false;
      }

      const audioUrl = resolvedToken
        ? `/api/yt-audio?videoId=${vid}&st=${encodeURIComponent(resolvedToken)}`
        : `/api/yt-audio?videoId=${vid}`;

      let audio: HTMLAudioElement;
      if (primed) {
        try { primed.pause(); } catch {}
        audio = primed;
      } else {
        audio = new Audio();
        audio.preload = "auto";
        audio.setAttribute('playsinline', 'true');
        audio.setAttribute('webkit-playsinline', 'true');
      }
      audio.src = audioUrl;
      audio.volume = 1.0;
      audioRef.current = audio;

      // Sincronizar audioSession en 'playback' (o 'auto' si el mic está activo)
      // para ignorar el botón físico lateral de silencio en iPhone y entregar calidad completa
      audioService.syncAudioSessionMode(audioService.isMicActive());

      // AudioContext dedicado exclusivamente a la reproducción musical ({ latencyHint: 'playback' }).
      // AISLAMIENTO TOTAL: Este contexto jamás se conecta al micrófono, garantizando que el OS móvil
      // no detecte un grafo bidireccional y preserve el volumen y ecualización estéreo al 100%.
      const ctx = audioService.getPlaybackContext();
      if (ctx.state !== 'running' && ctx.state !== 'closed') {
        await ctx.resume().catch(() => {});
      }
      audioContextRef.current = ctx;

      const source = ctx.createMediaElementSource(audio);
      mediaElementSourceRef.current = source;
      const splitter = ctx.createChannelSplitter(2);
      splitterRef.current = splitter;
      source.connect(splitter);

      const merger = ctx.createChannelMerger(2);

      // ═════════════════════════════════════════════════════════════════
      // 1. RUTA DE GRAVES (< 200 Hz): Bombo, Bajo Eléctrico y Subgrave
      // Linkwitz-Riley 24 dB/octava sumado en mono con polaridad positiva (v1.0.41)
      // ═════════════════════════════════════════════════════════════════
      const bassLp1L = ctx.createBiquadFilter();
      bassLp1L.type = 'lowpass';
      bassLp1L.frequency.value = 200;
      bassLp1L.Q.value = 0.707;

      const bassLp2L = ctx.createBiquadFilter();
      bassLp2L.type = 'lowpass';
      bassLp2L.frequency.value = 200;
      bassLp2L.Q.value = 0.707;

      const bassLp1R = ctx.createBiquadFilter();
      bassLp1R.type = 'lowpass';
      bassLp1R.frequency.value = 200;
      bassLp1R.Q.value = 0.707;

      const bassLp2R = ctx.createBiquadFilter();
      bassLp2R.type = 'lowpass';
      bassLp2R.frequency.value = 200;
      bassLp2R.Q.value = 0.707;

      splitter.connect(bassLp1L, 0);
      bassLp1L.connect(bassLp2L);

      splitter.connect(bassLp1R, 1);
      bassLp1R.connect(bassLp2R);

      // Suma mono exacta de graves
      const bassMonoL = ctx.createGain();
      const bassMonoR = ctx.createGain();
      bassMonoL.gain.value = 0.5;
      bassMonoR.gain.value = 0.5;

      const bassBus = ctx.createGain();
      bassLp2L.connect(bassMonoL);
      bassLp2R.connect(bassMonoR);
      bassMonoL.connect(bassBus);
      bassMonoR.connect(bassBus);

      // Filtro subsónico: elimina ruidos mecánicos e infrasonidos inaudibles (< 40 Hz)
      const bassSubsonicCut = ctx.createBiquadFilter();
      bassSubsonicCut.type = 'highpass';
      bassSubsonicCut.frequency.value = 40;
      bassSubsonicCut.Q.value = 0.707;
      bassSubsonicCutRef.current = bassSubsonicCut;

      // Filtro Low-Shelf a 80 Hz: 0 dB para conservar toda la pegada de la batería y el bajo
      const bassSub80Shelf = ctx.createBiquadFilter();
      bassSub80Shelf.type = 'lowshelf';
      bassSub80Shelf.frequency.value = 80;
      bassSub80Shelf.gain.value = 0; // Se ajusta en updateMix
      bassSub80ShelfRef.current = bassSub80Shelf;

      const bassGain = ctx.createGain();
      bassGain.gain.value = initialDrumBoost;
      bassGainRef.current = bassGain;

      bassBus.connect(bassSubsonicCut);
      bassSubsonicCut.connect(bassSub80Shelf);
      bassSub80Shelf.connect(bassGain);

      // Inyección idéntica en fase a ambos canales (inmune a cancelación mono)
      bassGain.connect(merger, 0, 0); // Canal L
      bassGain.connect(merger, 0, 1); // Canal R

      // ═════════════════════════════════════════════════════════════════
      // 2. RUTA VOCAL MEDIA (200 Hz – 6.500 Hz)
      // Matriz Mid/Side quirúrgica de la v1.0.41
      // ═════════════════════════════════════════════════════════════════
      // A) Extracción Mid = 0.5 * (L + R) (Voz frontal y centro instrumental)
      const midSumL = ctx.createGain();
      const midSumR = ctx.createGain();
      midSumL.gain.value = 0.5;
      midSumR.gain.value = 0.5;

      const midBus = ctx.createGain();
      splitter.connect(midSumL, 0);
      splitter.connect(midSumR, 1);
      midSumL.connect(midBus);
      midSumR.connect(midBus);

      // Filtros pasa-banda vocal para Mid (v1.0.41: 200 Hz a 6500 Hz, Q = 0.707)
      const midHp = ctx.createBiquadFilter();
      midHp.type = 'highpass';
      midHp.frequency.value = 200;
      midHp.Q.value = 0.707;

      const midLp = ctx.createBiquadFilter();
      midLp.type = 'lowpass';
      midLp.frequency.value = 6500;
      midLp.Q.value = 0.707;

      const midCenterGain = ctx.createGain();
      midCenterGain.gain.value = initialVocalLevel === 0 ? 0 : Math.pow(initialVocalLevel, 1.8) * 0.985 + 0.015;
      midCenterGainRef.current = midCenterGain;

      midBus.connect(midHp);
      midHp.connect(midLp);
      midLp.connect(midCenterGain);

      // Enrutamiento del centro atenuado a L y R
      midCenterGain.connect(merger, 0, 0);
      midCenterGain.connect(merger, 0, 1);

      // B) Extracción Side = 0.5 * (L - R) (Estéreo instrumental sin voz central)
      const sideSubL = ctx.createGain();
      const sideSubR = ctx.createGain();
      sideSubL.gain.value = 0.5;
      sideSubR.gain.value = -0.5;

      const sideBus = ctx.createGain();
      splitter.connect(sideSubL, 0);
      splitter.connect(sideSubR, 1);
      sideSubL.connect(sideBus);
      sideSubR.connect(sideBus);

      // Filtros pasa-banda para Side (v1.0.41: 200 Hz a 6500 Hz, Q = 0.707)
      const sideHp = ctx.createBiquadFilter();
      sideHp.type = 'highpass';
      sideHp.frequency.value = 200;
      sideHp.Q.value = 0.707;

      const sideLp = ctx.createBiquadFilter();
      sideLp.type = 'lowpass';
      sideLp.frequency.value = 6500;
      sideLp.Q.value = 0.707;

      // Filtro dinámico de reverberación lateral (v1.0.41: Q = 0.707, 1800 Hz, máx -2.5 dB)
      const sideReverbNotch = ctx.createBiquadFilter();
      sideReverbNotch.type = 'peaking';
      sideReverbNotch.frequency.value = 1800;
      sideReverbNotch.Q.value = 0.707;
      sideReverbNotch.gain.value = initialVocalLevel < 0.5 ? -2.5 * ((0.5 - initialVocalLevel) / 0.5) : 0;
      sideReverbNotchRef.current = sideReverbNotch;

      const sideBusGain = ctx.createGain();
      sideBusGain.gain.value = 1.0 + (0.25 * (1.0 - initialVocalLevel));
      sideBusGainRef.current = sideBusGain;

      sideBus.connect(sideHp);
      sideHp.connect(sideLp);
      sideLp.connect(sideReverbNotch);
      sideReverbNotch.connect(sideBusGain);

      // Salida Side Estéreo Limpia sin retardo Haas (v1.0.41):
      // Canal L recibe Side directo en fase positiva (+1.0)
      sideBusGain.connect(merger, 0, 0);

      // Canal R recibe Side invertido (-1.0) para completar la matriz Mid/Side limpia
      const sideInvertR = ctx.createGain();
      sideInvertR.gain.value = -1.0;
      sideInvertRRef.current = sideInvertR;
      sideBusGain.connect(sideInvertR);
      sideInvertR.connect(merger, 0, 1);

      // ═════════════════════════════════════════════════════════════════
      // 3. RUTA DE AGUDOS Y AIRE (> 6.500 Hz): Platillos, Hi-Hats y Sizzle
      // Preservación estéreo nítida y cristalina (v1.0.41)
      // ═════════════════════════════════════════════════════════════════
      const highHpL = ctx.createBiquadFilter();
      highHpL.type = 'highpass';
      highHpL.frequency.value = 6500;
      highHpL.Q.value = 0.707;

      const highHpR = ctx.createBiquadFilter();
      highHpR.type = 'highpass';
      highHpR.frequency.value = 6500;
      highHpR.Q.value = 0.707;

      splitter.connect(highHpL, 0);
      splitter.connect(highHpR, 1);

      highHpL.connect(merger, 0, 0);
      highHpR.connect(merger, 0, 1);

      // ═════════════════════════════════════════════════════════════════
      // 4. CADENA DE MASTERIZACIÓN Y CONTROL DINÁMICO
      // merger -> makeupGain -> compressor -> masterGain -> brickwallLimiter -> destination
      // ═════════════════════════════════════════════════════════════════
      const makeupGain = ctx.createGain();
      makeupGain.gain.value = 1.0 + (0.20 * (1.0 - initialVocalLevel));
      makeupGainRef.current = makeupGain;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-3.0, ctx.currentTime);
      compressor.knee.setValueAtTime(8, ctx.currentTime);
      compressor.ratio.setValueAtTime(3.5, ctx.currentTime);
      compressor.attack.setValueAtTime(0.015, ctx.currentTime);
      compressor.release.setValueAtTime(0.15, ctx.currentTime);
      compressorRef.current = compressor;

      const isIosDevice = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);
      const isHeadphones = audioService.isUsingHeadphones();
      const isMicActiveNow = audioService.isMicActive() || audioService.isMicListening() || isMicActiveGlobal();
      const baseMaster = isIosDevice ? 1.15 : 1.0;
      const boostMultiplier = 2.5;
      const targetGain = isHeadphones ? 1.0 : (isMicActiveNow ? baseMaster * boostMultiplier : baseMaster);

      const masterGain = ctx.createGain();
      masterGain.gain.value = targetGain * userMasterVolumeRef.current;
      masterGainRef.current = masterGain;

      // Limitador de estudio tipo Brickwall en -0.2 dB con ratio 12 fiel a v1.0.53 con refuerzo anti-ducking 2.5x
      const brickwallLimiter = ctx.createDynamicsCompressor();
      brickwallLimiter.threshold.setValueAtTime(-0.2, ctx.currentTime);
      brickwallLimiter.knee.setValueAtTime(4, ctx.currentTime);
      brickwallLimiter.ratio.setValueAtTime(12.0, ctx.currentTime);
      brickwallLimiter.attack.setValueAtTime(0.001, ctx.currentTime);
      brickwallLimiter.release.setValueAtTime(0.08, ctx.currentTime);

      const trackOutputGain = ctx.createGain();
      trackOutputGain.gain.value = 1.0; // Ganancia unitaria fija para el bus de grabación de estudio
      trackOutputGainRef.current = trackOutputGain;

      // Analizador de referencia para Bleed Gate (detector anti-acople en micrófono)
      const backingAnalyser = ctx.createAnalyser();
      backingAnalyser.fftSize = 256;
      backingAnalyserRef.current = backingAnalyser;

      // Fase 3: Conexión limpia y directa sin filtros de coloración en el master:
      merger.connect(makeupGain);
      makeupGain.connect(compressor);
      compressor.connect(trackOutputGain); // Bus de grabación (getTrackOutputGain)
      compressor.connect(backingAnalyser); // Monitor de energía para Bleed Gate
      compressor.connect(masterGain);      // Bus de altavoces
      masterGain.connect(brickwallLimiter); // Limitador de estudio transparente
      brickwallLimiter.connect(ctx.destination);

      // Aplicar ganancias iniciales exactas
      vocalLevelRef.current = initialVocalLevel;
      drumBoostRef.current = initialDrumBoost;
      updateMix(initialVocalLevel, initialDrumBoost);

      // Eventos de estado del elemento Audio
      audio.addEventListener('loadedmetadata', () => {
        if (audioRef.current !== audio) return;
        if (audio.duration && !isNaN(audio.duration)) {
          setDuration(audio.duration);
        }
      });
      audio.addEventListener('durationchange', () => {
        if (audioRef.current !== audio) return;
        if (audio.duration && !isNaN(audio.duration)) {
          setDuration(audio.duration);
        }
      });
      audio.addEventListener('canplay', () => {
        if (audioRef.current !== audio) return;
        setIsReady(true);
        if (audio.paused && wantsAutoPlayRef.current && !isUserPausedRef.current && !isFinishedRef.current) {
          audio.play().then(() => {
            setIsPlaying(true);
            setIsFinished(false);
          }).catch(() => {});
        }
      });
      audio.addEventListener('canplaythrough', () => {
        if (audioRef.current !== audio) return;
        setIsReady(true);
      });
      audio.addEventListener('loadeddata', () => {
        if (audioRef.current !== audio) return;
        setIsReady(true);
      });
      audio.addEventListener('timeupdate', () => {
        if (audioRef.current !== audio) return;
        setCurrentTime(audio.currentTime);
      });
      audio.addEventListener('play', () => {
        if (audioRef.current !== audio) return;
        isUserPausedRef.current = false;
        setIsPlaying(true);
        setIsFinished(false);
      });
      audio.addEventListener('playing', () => {
        if (audioRef.current !== audio) return;
        isUserPausedRef.current = false;
        setIsPlaying(true);
        setIsFinished(false);
      });
      audio.addEventListener('pause', () => {
        if (audioRef.current !== audio) return;
        // En iOS Safari, cuando el micrófono se activa con getUserMedia, el navegador
        // interrumpe y pausa forzosamente los elementos <audio>. Si el usuario NO pausó
        // la música deliberadamente, restauramos la reproducción al instante.
        // Al terminar también llega 'pause' (antes de 'ended'): reanudar ahí reiniciaría la canción.
        if (!isUserPausedRef.current && !isFinishedRef.current && !audio.ended) {
          const ctx = audioContextRef.current || audioService.getPlaybackContext();
          if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') {
            ctx.resume().catch(() => {});
          }
          audio.play().then(() => {
            setIsPlaying(true);
          }).catch(() => {
            setIsPlaying(false);
          });
          return;
        }
        setIsPlaying(false);
      });
      audio.addEventListener('ended', () => { 
        if (audioRef.current !== audio) return;
        isFinishedRef.current = true;
        isUserPausedRef.current = true;
        wantsAutoPlayRef.current = false;
        setIsPlaying(false); 
        setIsFinished(true); 
      });
      let retryCount = 0;
      let finishWait: ((ok: boolean) => void) | null = null;

      // Segundo al que volver si la transmisión se corta a mitad de la canción
      let resumeAt = 0;
      audio.addEventListener('loadedmetadata', () => {
        if (audioRef.current !== audio || resumeAt <= 0) return;
        audio.currentTime = resumeAt;
        resumeAt = 0;
      });

      audio.addEventListener('error', async () => {
        if (audioRef.current !== audio) return;
        const mediaErr = audio.error;
        console.warn('Aviso en elemento Audio Web Audio:', {
          code: mediaErr?.code,
          message: mediaErr?.message,
          src: audio.src
        });
        if (retryCount < 2) {
          retryCount++;
          console.info(`[Audio DSP] Reintentando transmisión directa (${retryCount}/2)...`);
          const attempt = retryCount;
          resumeAt = Math.max(resumeAt, audio.currentTime || 0);
          // El token dura 15 min: reintentar con el mismo fallaría siempre si ya venció
          resolvedToken = (await fetchStreamToken()) || resolvedToken;
          if (audioRef.current !== audio) return;
          const tokenParam = resolvedToken ? `&st=${encodeURIComponent(resolvedToken)}` : '';
          audio.src = `/api/yt-audio?videoId=${vid}${tokenParam}&retry=${attempt}&t=${Date.now()}`;
          audio.load();
          if (!isUserPausedRef.current) {
            audio.play().catch(() => {});
          }
          return;
        }
        setError('Error al transmitir el audio en el motor DSP.');
        finishWait?.(false);
      });

      audio.load();

      // Esperar a que el audio tenga datos suficientes antes de resolver initAudio.
      // No resolvemos prematuramente en el primer 'error' para dejar actuar a los reintentos.
      const loadedOk = await new Promise<boolean>((resolve) => {
        let resolved = false;
        let timeoutId: ReturnType<typeof setTimeout> | null = null;
        const finish = (ok: boolean) => {
          if (resolved) return;
          resolved = true;
          if (timeoutId) clearTimeout(timeoutId);
          finishWait = null;
          cleanup();
          // Carga obsoleta (el usuario salió o eligió otra canción): no tocar el estado de la nueva
          if (loadSeqRef.current !== currentLoadSeq) {
            resolve(false);
            return;
          }
          if (ok) {
            if (audio.duration && !isNaN(audio.duration) && Number.isFinite(audio.duration)) {
              setDuration(audio.duration);
            }
            setIsReady(true);
            if (autoPlay && audio.paused && !isUserPausedRef.current && !isFinishedRef.current) {
              audio.play().then(() => {
                setIsPlaying(true);
                setIsFinished(false);
              }).catch(() => {});
            }
          }
          resolve(ok);
        };
        finishWait = finish;

        const onReady = () => finish(true);
        const cleanup = () => {
          audio.removeEventListener('canplay', onReady);
          audio.removeEventListener('loadeddata', onReady);
          audio.removeEventListener('loadedmetadata', onReady);
        };

        audio.addEventListener('canplay', onReady);
        audio.addEventListener('loadeddata', onReady);
        audio.addEventListener('loadedmetadata', onReady);

        if (audio.readyState >= 2) {
          finish(true);
          return;
        }

        // Tope de espera: al vencer, la vista avisa y vuelve al catálogo, así que se da margen a conexiones lentas
        timeoutId = setTimeout(() => finish(false), 20000);
      });

      if (autoPlay && loadedOk) {
        if (ctx.state !== 'running' && ctx.state !== 'closed') {
          ctx.resume().catch(() => {});
        }
        audio.play().then(() => {
          setIsPlaying(true);
          setIsFinished(false);
        }).catch((err) => {
          console.warn('Autoplay bloqueado por el navegador (requiere interacción táctil):', err);
        });
      }
      return loadedOk;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al inicializar Web Audio');
      return false;
    }
  }, [initialVideoId, destroy, updateMix]);

  // Lectura continua de tiempo a 60 FPS para el bucle de animación
  const getCurrentTime = useCallback(() => {
    return audioRef.current ? audioRef.current.currentTime : 0;
  }, []);

  const play = useCallback(async (): Promise<boolean> => {
    if (!audioRef.current || !audioContextRef.current) return false;
    try {
      isUserPausedRef.current = false;
      isFinishedRef.current = false;
      wantsAutoPlayRef.current = true;
      if (audioRef.current.error) {
        setError(null);
        audioRef.current.load();
      }
      if (audioContextRef.current.state !== 'running' && audioContextRef.current.state !== 'closed') {
        await audioContextRef.current.resume();
      }
      await audioRef.current.play();
      setIsPlaying(true);
      setIsFinished(false);
      return true;
    } catch (err) {
      console.warn('Autoplay bloqueado por el navegador (requiere interacción táctil):', err);
      return false;
    }
  }, []);

  const pause = useCallback(() => {
    isUserPausedRef.current = true;
    wantsAutoPlayRef.current = false;
    if (audioRef.current) {
      audioRef.current.pause();
    }
    setIsPlaying(false);
  }, []);

  const togglePlay = useCallback(async () => {
    if (!audioRef.current || !audioContextRef.current) return;
    if (audioContextRef.current.state !== 'running' && audioContextRef.current.state !== 'closed') {
      await audioContextRef.current.resume();
    }
    if (isPlaying) {
      pause();
    } else {
      await play();
    }
  }, [isPlaying, play, pause]);
  
  const setTime = useCallback((time: number) => {
    if (audioRef.current) {
      audioRef.current.currentTime = time;
      setCurrentTime(time);
      if (audioRef.current.duration && time < audioRef.current.duration - 0.5) {
        setIsFinished(false);
      }
    }
  }, []);

  const ensureContextActive = useCallback(async () => {
    const ctx = audioContextRef.current || audioService.getPlaybackContext();
    if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') {
      try {
        await ctx.resume();
      } catch {}
    }
    if (audioRef.current && !isUserPausedRef.current && audioRef.current.paused) {
      try {
        await audioRef.current.play();
        setIsPlaying(true);
      } catch {}
    }
  }, []);

  const getTrackOutputGain = useCallback(() => {
    return trackOutputGainRef.current;
  }, []);

  const getAudioContext = useCallback(() => {
    return audioContextRef.current || audioService.getPlaybackContext();
  }, []);

  // Medición de RMS en tiempo real de la pista musical para la compuerta anti-acople
  const getBackingRms = useCallback((): number => {
    if (!backingAnalyserRef.current) return 0;
    if (!backingTimeDomainRef.current || backingTimeDomainRef.current.length !== backingAnalyserRef.current.fftSize) {
      backingTimeDomainRef.current = new Float32Array(backingAnalyserRef.current.fftSize);
    }
    backingAnalyserRef.current.getFloatTimeDomainData(backingTimeDomainRef.current);
    let sum = 0;
    const len = backingTimeDomainRef.current.length;
    for (let i = 0; i < len; i++) {
      const v = backingTimeDomainRef.current[i];
      sum += v * v;
    }
    return Math.sqrt(sum / len);
  }, []);

  // Compensación automática de ganancia en caliente en los altavoces cuando el micrófono se activa/desactiva (v1.0.53)
  useEffect(() => {
    const handleMicState = (active: boolean) => {
      const ctx = audioContextRef.current || audioService.getPlaybackContext();
      if (ctx) {
        if (ctx.state !== 'running' && ctx.state !== 'closed') {
          ctx.resume().catch(() => {});
        }
        if (masterGainRef.current) {
          const isIos = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);
          const isHeadphones = audioService.isUsingHeadphones();
          const base = isIos ? 1.15 : 1.0;
          const boostMultiplier = 2.5;
          const target = isHeadphones ? 1.0 : (active ? base * boostMultiplier : base);
          masterGainRef.current.gain.setTargetAtTime(
            target * userMasterVolumeRef.current,
            ctx.currentTime,
            0.03
          );
        }
      }
      if (active && audioRef.current && !isUserPausedRef.current && audioRef.current.paused) {
        audioRef.current.play().then(() => {
          setIsPlaying(true);
        }).catch(() => {});
      }
    };

    const unsubscribe = subscribeMicActive(handleMicState);
    const windowHandler = (e: Event) => {
      const customEvent = e as CustomEvent<{ active: boolean }>;
      handleMicState(!!customEvent.detail?.active);
    };
    window.addEventListener('laclave_mic_active', windowHandler);

    return () => {
      unsubscribe();
      window.removeEventListener('laclave_mic_active', windowHandler);
    };
  }, []);

  // Reanudar AudioContext y estado de audio al volver de pantalla bloqueada o segundo plano
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        const ctx = audioContextRef.current || audioService.getPlaybackContext();
        if (ctx && (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted')) {
          ctx.resume().catch(() => {});
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  useEffect(() => {
    return () => {
      destroy();
    };
  }, [destroy]);

  return { 
    initAudio, 
    togglePlay, 
    play, 
    pause, 
    setVocalVolume, 
    setDrumBoost, 
    setMasterVolume, 
    setTime, 
    getCurrentTime, 
    getAudioContext,
    getTrackOutputGain,
    getBackingRms,
    primeAudio,
    ensureContextActive,
    destroy, 
    isPlaying, 
    isReady, 
    currentTime, 
    duration, 
    error, 
    isFinished 
  };
}
