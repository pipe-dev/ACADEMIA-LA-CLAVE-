'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { audioService } from '../../utils/audioService';
import { calculateCentsOff } from '../../utils/pitchUtils';
import {
  getComfortableChromaticNotes,
  generateUserNotePool,
  getStoredVoiceGender,
  voicePlayback,
  ChromaticNoteButtonInfo
} from '../../utils/voicePlaybackService';
import confetti from 'canvas-confetti';
import { emitStreakEligibleAction } from '../../utils/streakPrompt';
import { emitQuestEvent } from '../../utils/dailyQuestsEngine';
import { SavedVocalRangeData, StabilityPhase, StabilityTrailPoint } from './stabilityTypes';

// El reloj de 10 s arranca al sostener la nota este tiempo, o tras la espera máxima si no se logra
const START_HOLD_MS = 200;
const MAX_WAIT_MS = 10000;
// Cortes así de breves (vibrato, parpadeos del detector) no rompen la nota sostenida
const GAP_TOLERANCE_MS = 300;

export interface UseStabilityEngineProps {
  isOpen?: boolean;
  isEmbeddedView?: boolean;
  onGrantXp?: (amount: number) => void;
}

export function useStabilityEngine({
  isOpen = true,
  isEmbeddedView = false,
  onGrantXp
}: UseStabilityEngineProps) {
  // Tolerancia acústica pedagógica estándar: ±25 cents (1/4 semitono)
  const STABILITY_TOLERANCE_CENTS = 25;

  const getInitialRangeState = (): SavedVocalRangeData | null => {
    try {
      const saved = localStorage.getItem('laclave_vocal_range_saved');
      if (saved) return JSON.parse(saved) as SavedVocalRangeData;
    } catch {}
    return null;
  };

  const [effectiveRangeData, setEffectiveRangeData] = useState<SavedVocalRangeData | null>(
    getInitialRangeState
  );
  const [gender, setGender] = useState<'masculino' | 'femenino'>(() => getStoredVoiceGender('femenino'));
  const [selectedOctave, setSelectedOctave] = useState<number | null>(null);

  // Sync vocal range when opened
  useEffect(() => {
    if (!isOpen && !isEmbeddedView) return;
    try {
      const savedRange = localStorage.getItem('laclave_vocal_range_saved');
      if (savedRange) setEffectiveRangeData(JSON.parse(savedRange));
    } catch {}
    setGender(getStoredVoiceGender('femenino'));
  }, [isOpen, isEmbeddedView]);

  // Preload real vocal recordings
  useEffect(() => {
    if (isOpen || isEmbeddedView) voicePlayback.preloadNotes(gender);
  }, [gender, isOpen, isEmbeddedView]);

  const userNotePool = useMemo(
    () => generateUserNotePool(effectiveRangeData, gender),
    [effectiveRangeData, gender]
  );

  // Chromatic data with active octave support
  const chromaticData = useMemo(
    () => getComfortableChromaticNotes(effectiveRangeData, gender, selectedOctave ?? undefined),
    [effectiveRangeData, gender, selectedOctave]
  );

  const { naturalNotes, sharpNotes, allNotes, availableOctaves, currentOctave } = chromaticData;

  const isNoteInRange = useCallback(
    (note: ChromaticNoteButtonInfo): boolean =>
      userNotePool.some(p => p.midi === note.midi),
    [userNotePool]
  );

  // Selected note initialization
  const [selectedNote, setSelectedNote] = useState<ChromaticNoteButtonInfo>(() => {
    const range = getInitialRangeState();
    const voiceGender = getStoredVoiceGender('femenino');
    const chrom = getComfortableChromaticNotes(range, voiceGender);
    const pool = generateUserNotePool(range, voiceGender);
    const pick = (n: ChromaticNoteButtonInfo) => pool.some(p => p.midi === n.midi);
    return (
      chrom.naturalNotes.find(n => n.semitone === 9 && pick(n)) ||
      chrom.naturalNotes.find(pick) ||
      chrom.naturalNotes[0] ||
      chrom.allNotes[0]
    );
  });

  // When changing octave, ensure selected note belongs to the current octave
  const handleSelectOctave = useCallback((oct: number) => {
    audioService.playClickSound();
    setSelectedOctave(oct);
    const targetNotes = getComfortableChromaticNotes(effectiveRangeData, gender, oct);
    const matchingNote = targetNotes.allNotes.find(n => n.name.toUpperCase() === selectedNote.name.toUpperCase()) ||
      targetNotes.naturalNotes[0] ||
      targetNotes.allNotes[0];
    if (matchingNote) {
      setSelectedNote(matchingNote);
      voicePlayback.playVoiceNote(
        { name: matchingNote.displayName || matchingNote.name, midi: matchingNote.midi, frequency: matchingNote.frequency, octave: matchingNote.octave },
        gender,
        2.0
      );
    }
  }, [effectiveRangeData, gender, selectedNote.name]);

  const handleSelectNote = useCallback((note: ChromaticNoteButtonInfo) => {
    audioService.playClickSound();
    setSelectedNote(note);
    setSelectedOctave(note.octave);
    voicePlayback.playVoiceNote(
      { name: note.displayName || note.name, midi: note.midi, frequency: note.frequency, octave: note.octave },
      gender,
      2.0
    );
  }, [gender]);

  // Challenge phase: 'setup' | 'singing' | 'results'
  const [phase, setPhase] = useState<StabilityPhase>('setup');

  const [timeLeft, setTimeLeft] = useState<number>(10);
  const [inTuneSeconds, setInTuneSeconds] = useState<number>(0);
  const [currentPitch, setCurrentPitch] = useState<number | null>(null);
  const [centsOff, setCentsOff] = useState<number>(0);
  const [isCurrentlyInTune, setIsCurrentlyInTune] = useState<boolean>(false);
  const [trailPoints, setTrailPoints] = useState<StabilityTrailPoint[]>([]);

  // Results metrics
  const [finalScore, setFinalScore] = useState<number>(0);
  const [xpMultiplier, setXpMultiplier] = useState<number>(1.0);
  const [earnedXp, setEarnedXp] = useState<number>(0);
  const [stabilityPercent, setStabilityPercent] = useState<number>(0);
  const [micError, setMicError] = useState<string | null>(null);

  // Performance refs
  const animFrameRef = useRef<number | null>(null);
  const challengeStartTimeRef = useRef<number>(0);
  const inTuneMsRef = useRef<number>(0);
  const latestPitchRef = useRef<number | null>(null);
  const lastStateUpdateRef = useRef<number>(0);
  const lastPointTimeRef = useRef<number>(0);
  const lastVibeRef = useRef<number>(0);
  const trailPointsRef = useRef<StabilityTrailPoint[]>([]);
  const isMountedRef = useRef<boolean>(true);
  const startSessionTokenRef = useRef<number>(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const cleanup = useCallback(() => {
    startSessionTokenRef.current++;
    audioService.stopMicrophone();
    voicePlayback.stopActiveSound();
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
  }, []);

  // Reset state on close
  useEffect(() => {
    if (!isOpen && !isEmbeddedView) {
      cleanup();
      setPhase('setup');
      setTimeLeft(10);
      setInTuneSeconds(0);
      setCurrentPitch(null);
      setCentsOff(0);
      setIsCurrentlyInTune(false);
      setTrailPoints([]);
    }
    return () => cleanup();
  }, [isOpen, isEmbeddedView, cleanup]);

  const finishChallenge = useCallback(
    (heldSeconds: number) => {
      cleanup();
      setPhase('results');
      const clampedHeld = Math.min(10, Math.max(0, Number(heldSeconds.toFixed(1))));
      // Sin al menos 1 segundo afinado no hubo canto que premiar: ni XP ni racha
      const hasSung = clampedHeld >= 1.0;
      if (hasSung) emitStreakEligibleAction();
      const percent = Math.min(100, Math.round((clampedHeld / 10) * 100));
      setStabilityPercent(percent);

      if (clampedHeld >= 3.0) {
        emitQuestEvent('STABILITY_PASSED', 1);
      }

      try {
        const prevBest = parseFloat(localStorage.getItem('laclave_stability_max_sec') || '0') || 0;
        if (clampedHeld > prevBest) {
          localStorage.setItem('laclave_stability_max_sec', String(clampedHeld));
        }
      } catch {}

      let mult = hasSung ? 1.0 : 0;
      if (clampedHeld >= 8.5) mult = 3.0;
      else if (clampedHeld >= 6.0) mult = 2.0;
      else if (clampedHeld >= 3.0) mult = 1.5;

      const baseAmount = 25;
      const totalGrantedXp = Math.round(baseAmount * mult);

      setFinalScore(clampedHeld);
      setXpMultiplier(mult);
      setEarnedXp(totalGrantedXp);

      if (mult >= 2.0) {
        audioService.playBadgeUnlockedSound();
        try {
          confetti({ particleCount: 90, spread: 80, origin: { y: 0.6 } });
        } catch {}
      } else {
        audioService.playSoftDing();
      }

      if (onGrantXp && totalGrantedXp > 0) {
        onGrantXp(totalGrantedXp);
      }
    },
    [cleanup, onGrantXp]
  );

  const startChallenge = async () => {
    audioService.playClickSound();
    cleanup();
    const sessionToken = ++startSessionTokenRef.current;

    setMicError(null);
    setPhase('singing');
    setTimeLeft(10);
    setInTuneSeconds(0);
    setCurrentPitch(null);
    setCentsOff(0);
    setIsCurrentlyInTune(false);
    trailPointsRef.current = [];
    setTrailPoints([]);

    inTuneMsRef.current = 0;
    latestPitchRef.current = null;
    const now = performance.now();
    challengeStartTimeRef.current = now;
    lastStateUpdateRef.current = now;
    lastPointTimeRef.current = now;

    const targetFreq = selectedNote.frequency;

    const micSuccess = await audioService.startMicrophone((pitchHz) => {
      if (!isMountedRef.current || startSessionTokenRef.current !== sessionToken) return;
      if (pitchHz > 55 && pitchHz <= 1250) {
        latestPitchRef.current = pitchHz;
      } else {
        latestPitchRef.current = null;
      }
    });

    if (!isMountedRef.current || startSessionTokenRef.current !== sessionToken) {
      if (micSuccess) audioService.stopMicrophone();
      return;
    }

    if (!micSuccess) {
      setMicError('Se requiere permiso de micrófono para el Desafío de Estabilidad.');
      setPhase('setup');
      return;
    }

    // Los 10 segundos empiezan al alcanzar la nota: ni aceptar el permiso ni tomar aire los gasta
    const listeningSince = performance.now();
    let clockStarted = false;
    let inTuneSince: number | null = null;
    let lastInTuneAt = 0;
    lastStateUpdateRef.current = listeningSince;
    lastPointTimeRef.current = listeningSince;

    const loop = () => {
      if (!isMountedRef.current || startSessionTokenRef.current !== sessionToken) return;
      const currentTime = performance.now();
      const pitch = latestPitchRef.current;
      let inTune = false;
      let currentCents = 0;

      if (pitch !== null && pitch > 0 && targetFreq > 0) {
        // Cálculo logarítmico acústico con equivalencia de octava
        currentCents = calculateCentsOff(pitch, targetFreq, true);
        if (Math.abs(currentCents) <= STABILITY_TOLERANCE_CENTS) {
          inTune = true;

          if (currentTime - lastVibeRef.current > 1000) {
            audioService.vibrateInTune();
            lastVibeRef.current = currentTime;
          }
        }
      }

      const sinceInTune = currentTime - lastInTuneAt;
      if (!clockStarted) {
        inTuneSince = inTune ? inTuneSince ?? currentTime : null;
        if (inTuneSince !== null && currentTime - inTuneSince >= START_HOLD_MS) {
          clockStarted = true;
          challengeStartTimeRef.current = inTuneSince;
          inTuneMsRef.current = currentTime - inTuneSince;
        } else if (currentTime - listeningSince >= MAX_WAIT_MS) {
          clockStarted = true;
          challengeStartTimeRef.current = currentTime;
        }
      } else if (inTune && sinceInTune <= GAP_TOLERANCE_MS) {
        inTuneMsRef.current += sinceInTune;
      }
      if (inTune) lastInTuneAt = currentTime;

      const elapsedSec = clockStarted ? (currentTime - challengeStartTimeRef.current) / 1000 : 0;
      const remainingSec = Math.max(0, 10 - elapsedSec);

      // Grabar puntos de la curva de estabilidad cada ~75ms
      if (clockStarted && currentTime - lastPointTimeRef.current >= 75) {
        lastPointTimeRef.current = currentTime;
        trailPointsRef.current.push({
          time: Number(elapsedSec.toFixed(2)),
          centsOff: Math.max(-50, Math.min(50, Math.round(currentCents))),
          inTune: inTune && pitch !== null
        });
        if (trailPointsRef.current.length > 135) {
          trailPointsRef.current.shift();
        }
      }

      // Check if 10 seconds finished
      if (remainingSec <= 0) {
        // Un corte breve justo al final tampoco descuenta
        if (!inTune && sinceInTune <= GAP_TOLERANCE_MS) inTuneMsRef.current += sinceInTune;
        const finalHeld = Math.min(10, inTuneMsRef.current / 1000);
        finishChallenge(finalHeld);
        return;
      }

      // Throttle React state updates to ~15 FPS (every 65ms) for ultra-smooth UI
      if (currentTime - lastStateUpdateRef.current >= 65) {
        lastStateUpdateRef.current = currentTime;
        setTimeLeft(Math.ceil(remainingSec));
        setInTuneSeconds(Number((inTuneMsRef.current / 1000).toFixed(1)));
        setCurrentPitch(pitch !== null ? Math.round(pitch) : null);
        setCentsOff(Math.max(-50, Math.min(50, Math.round(currentCents))));
        setIsCurrentlyInTune(inTune);
        setTrailPoints([...trailPointsRef.current]);
      }

      animFrameRef.current = requestAnimationFrame(loop);
    };

    animFrameRef.current = requestAnimationFrame(loop);
  };

  const handleRetry = () => {
    startChallenge();
  };

  const handleChangeNote = () => {
    cleanup();
    setPhase('setup');
    setTimeLeft(10);
    setInTuneSeconds(0);
    setCurrentPitch(null);
    setCentsOff(0);
    setIsCurrentlyInTune(false);
  };

  return {
    phase,
    setPhase,
    gender,
    effectiveRangeData,
    availableOctaves,
    currentOctave,
    selectedOctave,
    setSelectedOctave: handleSelectOctave,
    naturalNotes,
    sharpNotes,
    allNotes,
    selectedNote,
    setSelectedNote: handleSelectNote,
    isNoteInRange,
    startChallenge,
    handleRetry,
    handleChangeNote,
    cleanup,
    timeLeft,
    inTuneSeconds,
    currentPitch,
    centsOff,
    isCurrentlyInTune,
    trailPoints,
    toleranceCents: STABILITY_TOLERANCE_CENTS,
    finalScore,
    xpMultiplier,
    earnedXp,
    stabilityPercent,
    micError
  };
}
