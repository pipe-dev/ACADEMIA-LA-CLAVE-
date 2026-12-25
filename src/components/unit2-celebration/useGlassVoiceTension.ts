// src/components/unit2-celebration/useGlassVoiceTension.ts
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { audioService } from '../../utils/audioService';
import { notifyMicError } from '../../utils/micErrorToast';
import { subscribeMicActive } from '../../utils/micEvents';

interface UseGlassVoiceTensionProps {
  isOpen: boolean;
  isShattered: boolean;
  onShatter: () => void;
}

export const useGlassVoiceTension = ({
  isOpen,
  isShattered,
  onShatter,
}: UseGlassVoiceTensionProps) => {
  const [isActive, setIsActive] = useState(false);
  const [progress, setProgress] = useState(0);
  const [detectedPitch, setDetectedPitch] = useState<number | null>(null);

  const isActiveRef = useRef<boolean>(false);
  const progressRef = useRef<number>(0);
  const hasShatteredRef = useRef<boolean>(false);
  const isOpenRef = useRef<boolean>(isOpen);
  const isShatteredPropRef = useRef<boolean>(isShattered);
  const lastTimeRef = useRef<number>(0);
  const lastVoiceTimeRef = useRef<number>(0);
  const consecutiveVoiceFramesRef = useRef<number>(0);

  const onShatterRef = useRef(onShatter);
  useEffect(() => {
    onShatterRef.current = onShatter;
  }, [onShatter]);

  useEffect(() => {
    isOpenRef.current = isOpen;
    isShatteredPropRef.current = isShattered;
  }, [isOpen, isShattered]);

  const resetTension = useCallback(() => {
    progressRef.current = 0;
    hasShatteredRef.current = false;
    setProgress(0);
    setIsActive(false);
    isActiveRef.current = false;
    consecutiveVoiceFramesRef.current = 0;
    setDetectedPitch(null);
    lastTimeRef.current = performance.now();
    lastVoiceTimeRef.current = performance.now();
  }, []);

  const handleStart = useCallback(async () => {
    lastTimeRef.current = performance.now();
    lastVoiceTimeRef.current = performance.now();
    consecutiveVoiceFramesRef.current = 0;

    const success = await audioService.startMicrophone((pitchHz, vol) => {
      if (!isOpenRef.current || isShatteredPropRef.current || hasShatteredRef.current) return;

      const now = performance.now();
      const dt = Math.min(100, now - lastTimeRef.current);
      lastTimeRef.current = now;

      // 1. Fundamental Pitch in Human Vocal Singing Range (75 Hz to 1400 Hz)
      const hasVocalPitch = pitchHz >= 75 && pitchHz <= 1400;

      // 2. Volume threshold
      const hasVocalVolume = vol >= 0.006;

      // 3. Candidate vocal frame
      const isVocalCandidate = hasVocalPitch && hasVocalVolume;

      // 4. Temporal Debounce & Hangover Continuity Filter
      if (isVocalCandidate) {
        consecutiveVoiceFramesRef.current = Math.min(
          8,
          consecutiveVoiceFramesRef.current + 2
        );
        lastVoiceTimeRef.current = now;
      } else {
        consecutiveVoiceFramesRef.current = Math.max(
          0,
          consecutiveVoiceFramesRef.current - 1
        );
      }

      const isVoiceDetected =
        consecutiveVoiceFramesRef.current >= 2 ||
        (now - lastVoiceTimeRef.current < 200 &&
          consecutiveVoiceFramesRef.current > 0);

      if (isVoiceDetected && hasVocalPitch) {
        setDetectedPitch(Math.round(pitchHz));
      } else if (now - lastVoiceTimeRef.current > 600) {
        setDetectedPitch(null);
      }

      if (progressRef.current >= 100) return;

      let newProg = progressRef.current;
      if (isVoiceDetected) {
        const pitchBonus = pitchHz > 350 ? 1.25 : 1.0;
        const loudnessBonus = vol > 0.025 ? 1.25 : 1.0;
        newProg += (dt / 2200) * 100 * pitchBonus * loudnessBonus;
      }

      newProg = Math.max(0, Math.min(100, newProg));
      progressRef.current = newProg;
      setProgress(newProg);

      if (newProg >= 100 && !hasShatteredRef.current) {
        hasShatteredRef.current = true;
        audioService.stopMicrophone();
        onShatterRef.current();
      }
    });

    if (!isOpenRef.current || isShatteredPropRef.current) {
      if (success) audioService.stopMicrophone();
      return;
    }

    if (success) {
      setIsActive(true);
      isActiveRef.current = true;
    } else {
      notifyMicError();
    }
  }, []);

  useEffect(() => {
    if (!isOpen || isShattered) {
      audioService.stopMicrophone();
      isActiveRef.current = false;
      consecutiveVoiceFramesRef.current = 0;
    }
  }, [isOpen, isShattered]);

  // Si el teléfono corta el micrófono (llamada, bloqueo), vuelve a ofrecer el botón de activarlo
  useEffect(
    () =>
      subscribeMicActive((active) => {
        if (active || !isActiveRef.current) return;
        isActiveRef.current = false;
        setIsActive(false);
      }),
    []
  );

  useEffect(() => {
    return () => {
      audioService.stopMicrophone();
    };
  }, []);

  return {
    isActive,
    progress,
    detectedPitch,
    handleStart,
    resetTension,
  };
};
