// src/components/Unit3CelebrationModal.tsx
'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import confetti from 'canvas-confetti';
import { ActiveSphere, RhythmBeatState } from './unit3-rhythm/types';
import { DrumCanvas } from './unit3-rhythm/DrumCanvas';
import {
  playBassDrum,
  playBladeSwoosh,
  playDrumRollBuildup,
  playGoldenCrashFanfare,
  setRhythmAudioMuted,
} from './unit3-rhythm/rhythmAudio';

export interface Unit3CelebrationModalProps {
  isOpen: boolean;
  onContinue: () => void;
  bpm?: number;
  isMuted?: boolean;
  testStartBeat?: number; // 1, 2, 3, or 4 for testing
  testShowTrophy?: boolean;
}

export const Unit3CelebrationModal: React.FC<Unit3CelebrationModalProps> = ({
  isOpen,
  onContinue,
  bpm = 130,
  isMuted = false,
  testStartBeat = 1,
  testShowTrophy = false,
}) => {
  const [gameState, setGameState] = useState<RhythmBeatState>('PULSE_1');
  const [completedBeats, setCompletedBeats] = useState<number>(0);
  const [activeSpheres, setActiveSpheres] = useState<ActiveSphere[]>([]);
  const [isSlowMo, setIsSlowMo] = useState<boolean>(false);
  const [trophyReveal, setTrophyReveal] = useState<{
    x: number;
    y: number;
    origin: { x: number; y: number } | null;
  } | null>(null);

  const beatIntervalMs = 60000 / bpm; // 500ms at 120 BPM
  const gameStateRef = useRef<RhythmBeatState>('PULSE_1');
  const completedBeatsRef = useRef<number>(0);
  const activeSpheresRef = useRef<ActiveSphere[]>([]);
  const isTransitioningRef = useRef<boolean>(false);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    return () => {
      timersRef.current.forEach(clearTimeout);
      timersRef.current = [];
    };
  }, []);

  useEffect(() => {
    setRhythmAudioMuted(isMuted);
  }, [isMuted]);

  // Full-screen two-stage golden confetti celebration fired at the slice moment
  const fireTrophyConfetti = useCallback(() => {
    try {
      const count = 75;
      const defaults = {
        origin: { y: 0.62 },
        zIndex: 100,
      };

      const fire = (particleRatio: number, opts: confetti.Options) => {
        confetti({
          ...defaults,
          ...opts,
          particleCount: Math.floor(count * particleRatio),
        });
      };

      fire(0.25, {
        spread: 26,
        startVelocity: 45,
        colors: ['#f59e0b', '#fbbf24', '#fef08a'],
      });
      fire(0.2, {
        spread: 60,
        colors: ['#a855f7', '#c084fc', '#ffffff'],
      });
      fire(0.35, {
        spread: 100,
        decay: 0.91,
        scalar: 0.8,
        colors: ['#eab308', '#ca8a04', '#ffffff'],
      });
      fire(0.1, {
        spread: 120,
        startVelocity: 25,
        decay: 0.92,
        colors: ['#38bdf8', '#818cf8'],
      });

      const starTimer = setTimeout(() => {
        confetti({
          particleCount: 34,
          spread: 90,
          startVelocity: 38,
          decay: 0.9,
          scalar: 1.2,
          shapes: ['star'],
          colors: ['#fde047', '#fbbf24', '#f59e0b', '#ffffff'],
          origin: { y: 0.5 },
          zIndex: 100,
        });
      }, 320);
      timersRef.current.push(starTimer);
    } catch {
      // Ignored
    }
  }, []);

  useEffect(() => {
    gameStateRef.current = gameState;
  }, [gameState]);

  useEffect(() => {
    completedBeatsRef.current = completedBeats;
  }, [completedBeats]);

  const getDrumGeometry = () => {
    const canvasWidth = typeof window !== 'undefined' ? window.innerWidth : 430;
    const canvasHeight = typeof window !== 'undefined' ? window.innerHeight : 932;
    const drumW = canvasWidth * 1.22;
    const drumH = drumW * (681 / 1024);
    const drumY = canvasHeight - drumH + 42;
    const drumCenterY = drumY + drumH * 0.44;
    const drumRadiusX = drumW * 0.417;
    const drumRadiusY = drumH * 0.284;
    const drumSurfaceY = drumCenterY - drumRadiusY * 0.12;
    return { canvasWidth, canvasHeight, drumW, drumH, drumCenterY, drumRadiusX, drumRadiusY, drumSurfaceY };
  };

  // Create a sphere configured for its lane
  const createSphere = useCallback(
    (type: 'purple' | 'golden', lane: 'left' | 'right' | 'center', startDelayMs = 0): ActiveSphere => {
      const isGolden = type === 'golden';
      const now = performance.now() + startDelayMs;
      const halfFlightTime = beatIntervalMs;

      const { canvasWidth, canvasHeight, drumCenterY, drumRadiusY } = getDrumGeometry();

      let startX = canvasWidth * 0.5;
      let depthOffset = 0;
      if (lane === 'left') {
        startX = canvasWidth * 0.36 + (Math.random() - 0.5) * 30;
        // Lane left starts slightly forward (closer to camera)
        depthOffset = (0.15 + Math.random() * 0.25) * drumRadiusY;
      } else if (lane === 'right') {
        startX = canvasWidth * 0.64 + (Math.random() - 0.5) * 30;
        // Lane right starts slightly backwards (deeper into drumhead)
        depthOffset = (-0.15 - Math.random() * 0.25) * drumRadiusY;
      } else {
        depthOffset = (Math.random() - 0.5) * 0.3 * drumRadiusY;
      }

      const initialSurfaceY = drumCenterY + depthOffset;
      const startY = initialSurfaceY;
      const peakRatio = isGolden
        ? 0.12
        : lane === 'left'
        ? 0.13 + Math.random() * 0.05
        : 0.17 + Math.random() * 0.05;
      const peakY = canvasHeight * peakRatio;

      const tApex = halfFlightTime / 1000;
      const deltaY = startY - peakY;
      const g = (2 * deltaY) / (tApex * tApex);
      const vy0 = -g * tApex;

      return {
        id: Date.now() + Math.random(),
        type,
        x: startX,
        y: startY,
        surfaceY: initialSurfaceY,
        radius: isGolden ? 42 : 32,
        vx:
          lane === 'left'
            ? 20 + Math.random() * 25
            : lane === 'right'
            ? -(20 + Math.random() * 25)
            : (Math.random() - 0.5) * 30,
        vy: vy0,
        g,
        isCut: false,
        birthTime: now,
        peakTime: now + halfFlightTime,
        bounceCount: 0,
        seed: Math.random() * 1e9,
      };
    },
    [beatIntervalMs]
  );

  // Launch spheres for the active beat
  const launchSpheres = useCallback(
    (beatIndex: number) => {
      if (beatIndex === 4) {
        // Grand Golden Sphere in center
        const golden = createSphere('golden', 'center');
        activeSpheresRef.current = [golden];
        setActiveSpheres([golden]);
        playBassDrum(true);
      } else {
        // 2 simultaneous bouncing spheres on the drum!
        const s1 = createSphere('purple', 'left');
        const s2 = createSphere('purple', 'right', 60);
        activeSpheresRef.current = [s1, s2];
        setActiveSpheres([s1, s2]);
        playBassDrum(false);
      }
    },
    [createSphere]
  );

  // Reset sequence cleanly
  const resetToBeatOne = useCallback(() => {
    if (isTransitioningRef.current) return;
    setCompletedBeats(0);
    completedBeatsRef.current = 0;
    setGameState('PULSE_1');
    gameStateRef.current = 'PULSE_1';
    setIsSlowMo(false);
    setTrophyReveal(null);
    launchSpheres(1);
  }, [launchSpheres]);

  // Slice sphere callback from DrumCanvas
  const handleSliceSphere = useCallback(
    (sphere: ActiveSphere, _cutCoord: { x: number; y: number }) => {
      const currentBeat = completedBeatsRef.current + 1;

      if (sphere.type === 'golden') {
        // Grand Final Beat Sliced!
        setIsSlowMo(true);
        playGoldenCrashFanfare();
        fireTrophyConfetti();
        setCompletedBeats(4);
        completedBeatsRef.current = 4;
        setGameState('SLOWMO_CUT');
        gameStateRef.current = 'SLOWMO_CUT';

        const trophyTimer = setTimeout(() => {
          setGameState('TROPHY_REVEAL');
          gameStateRef.current = 'TROPHY_REVEAL';
          const canvasWidth = typeof window !== 'undefined' ? window.innerWidth : 430;
          const canvasHeight = typeof window !== 'undefined' ? window.innerHeight : 932;
          // Trophy bursts from the slice point, then settles at the drum center
          setTrophyReveal({
            x: canvasWidth * 0.5,
            y: canvasHeight * 0.24,
            origin: { x: sphere.x, y: sphere.y },
          });
        }, 650);
        timersRef.current.push(trophyTimer);
      } else {
        // Regular purple sphere 1, 2, 3 sliced
        playBladeSwoosh(0.85);
        setCompletedBeats(currentBeat);
        completedBeatsRef.current = currentBeat;

        // Replenish so 2 spheres continue bouncing until beat 3 is done!
        if (currentBeat < 3) {
          const nextPulseTimer = setTimeout(() => {
            if (gameStateRef.current !== 'TROPHY_REVEAL' && gameStateRef.current !== 'BUILDUP') {
              setGameState((`PULSE_${currentBeat + 1}`) as RhythmBeatState);
              const canvasWidth = typeof window !== 'undefined' ? window.innerWidth : 430;
              const lane = sphere.x < canvasWidth * 0.5 ? 'left' : 'right';
              const fresh = createSphere('purple', lane);
              const remaining = activeSpheresRef.current.filter((s) => s.id !== sphere.id && !s.isCut);
              activeSpheresRef.current = [...remaining, fresh];
              setActiveSpheres([...activeSpheresRef.current]);
            }
          }, 350);
          timersRef.current.push(nextPulseTimer);
        } else if (currentBeat === 3) {
          // Buildup to Golden Sphere
          setGameState('BUILDUP');
          gameStateRef.current = 'BUILDUP';
          playDrumRollBuildup();

          const goldenTimer = setTimeout(() => {
            if (gameStateRef.current !== 'TROPHY_REVEAL') {
              setGameState('GOLDEN_PULSE');
              gameStateRef.current = 'GOLDEN_PULSE';
              launchSpheres(4);
            }
          }, 400);
          timersRef.current.push(goldenTimer);
        }
      }
    },
    [launchSpheres, createSphere, fireTrophyConfetti]
  );

  // Initialize on open
  useEffect(() => {
    if (isOpen) {
      isTransitioningRef.current = false;
      if (testShowTrophy) {
        setCompletedBeats(4);
        completedBeatsRef.current = 4;
        setGameState('TROPHY_REVEAL');
        gameStateRef.current = 'TROPHY_REVEAL';
        setIsSlowMo(false);
        const canvasWidth = typeof window !== 'undefined' ? window.innerWidth : 430;
        const canvasHeight = typeof window !== 'undefined' ? window.innerHeight : 932;
        setTrophyReveal({ x: canvasWidth * 0.5, y: canvasHeight * 0.24, origin: null });
      } else if (testStartBeat === 4) {
        setCompletedBeats(3);
        completedBeatsRef.current = 3;
        setGameState('GOLDEN_PULSE');
        gameStateRef.current = 'GOLDEN_PULSE';
        setIsSlowMo(false);
        setTrophyReveal(null);
        launchSpheres(4);
      } else {
        resetToBeatOne();
      }
    }
  }, [isOpen, testShowTrophy, testStartBeat, resetToBeatOne, launchSpheres]);

  // Physics animation loop for sphere positions
  useEffect(() => {
    if (!isOpen) return;

    let animId: number;
    let lastTime = performance.now();

    const loop = (currentTime: number) => {
      const dt = Math.min((currentTime - lastTime) / 1000, 0.05);
      lastTime = currentTime;

      // Don't burn CPU on simulated physics while the tab is hidden (RAF keeps ticking in the background)
      if (typeof document !== 'undefined' && document.hidden) {
        animId = requestAnimationFrame(loop);
        return;
      }

      const spheres = activeSpheresRef.current;

      const { canvasWidth, canvasHeight, drumCenterY, drumRadiusX, drumRadiusY, drumSurfaceY } = getDrumGeometry();

      spheres.forEach((sphere) => {
        if (sphere.isCut || gameStateRef.current === 'TROPHY_REVEAL') return;

        const speedMultiplier = isSlowMo ? 0.3 : 1.0;
        const g = sphere.g * speedMultiplier;
        sphere.vy += g * dt;
        sphere.y += sphere.vy * dt * speedMultiplier;
        sphere.x += sphere.vx * dt * speedMultiplier;

        // Keep inside screen bounds (bounce off side walls)
        const margin = 45;
        if (sphere.x <= margin) {
          sphere.x = margin;
          sphere.vx = Math.abs(sphere.vx) || 50;
        } else if (sphere.x >= canvasWidth - margin) {
          sphere.x = canvasWidth - margin;
          sphere.vx = -(Math.abs(sphere.vx) || 50);
        }

        // Drum membrane bounce — energetic perpetual jump with forward/backward 2.5D depth!
        const currentSurfaceY = sphere.surfaceY ?? drumSurfaceY;
        if (sphere.y >= currentSurfaceY && sphere.vy > 0) {
          sphere.y = currentSurfaceY;

          const randomPeakRatio =
            sphere.type === 'golden'
              ? 0.10 + Math.random() * 0.10
              : 0.12 + Math.random() * 0.12;
          const peakY = canvasHeight * randomPeakRatio;
          const deltaY = currentSurfaceY - peakY;
          sphere.vy = -Math.sqrt(2 * sphere.g * deltaY);

          // Calculate a dynamic forward/backward depth for NEXT bounce inside drum ellipse
          const dxRatio = Math.min(0.85, Math.abs(sphere.x - canvasWidth * 0.5) / (drumRadiusX || 1));
          const safeYRange = Math.sqrt(Math.max(0.1, 1 - dxRatio * dxRatio)) * drumRadiusY * 0.62;
          // nextOffset: positive is forward/closer to camera (+Y), negative is backward/further (-Y)
          const nextOffset = (Math.random() * 2 - 1) * safeYRange;
          sphere.surfaceY = drumCenterY + nextOffset;

          // Organic wandering: each bounce randomly goes forward, backward, or eases to center
          const roll = Math.random();
          const center = canvasWidth * 0.5;
          if (sphere.x < center - 60) {
            if (roll < 0.55) {
              sphere.vx = 35 + Math.random() * 60; // hop forward (right)
            } else if (roll < 0.85) {
              sphere.vx = (Math.random() - 0.5) * 32; // stall / keep place
            } else {
              sphere.vx = -(20 + Math.random() * 40); // hop backward (left)
            }
          } else if (sphere.x > center + 60) {
            if (roll < 0.55) {
              sphere.vx = -(35 + Math.random() * 60); // hop forward (left)
            } else if (roll < 0.85) {
              sphere.vx = (Math.random() - 0.5) * 32; // stall / keep place
            } else {
              sphere.vx = 20 + Math.random() * 40; // hop backward (right)
            }
          } else {
            // Center zone: full random wander
            if (roll < 0.35) {
              sphere.vx = 30 + Math.random() * 55; // jump forward right
            } else if (roll < 0.7) {
              sphere.vx = -(30 + Math.random() * 55); // jump forward left
            } else {
              sphere.vx = (Math.random() - 0.5) * 32; // stay put
            }
          }

          playBassDrum(sphere.type === 'golden');
          sphere.bounceCount++;
        }
      });

      animId = requestAnimationFrame(loop);
    };

    animId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(animId);
  }, [isOpen, isSlowMo, resetToBeatOne]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#e9f0ff] select-none overflow-hidden animate-fade-in">
      {/* Technical Grid Background copied directly from AfinadorView */}
      <div className="absolute inset-0 bg-[linear-gradient(to_right,#1b2b3f15_1px,transparent_1px),linear-gradient(to_bottom,#1b2b3f15_1px,transparent_1px)] bg-[size:24px_24px] opacity-60 pointer-events-none" />

      {/* Main 3D Drum & Spheres Canvas */}
      <DrumCanvas
        spheres={activeSpheres}
        completedBeats={completedBeats}
        onSliceSphere={handleSliceSphere}
        isSlowMo={isSlowMo}
        trophyReveal={trophyReveal}
        onContinue={onContinue}
      />
    </div>
  );
};
