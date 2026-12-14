'use client';

import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {
  CharacterMorado,
  CharacterFucsia,
  CharacterAmarillo,
  CharacterNaranja,
} from './characters';
import type {
  CuteCharacterFucsiaRef,
  CuteCharacterFucsiaAnimatedRef,
  CuteCharacterNaranjaRef,
} from './characters';
import {CuteCharacterTactileCage} from './CuteCharacterTactileCage';
import {
  JELLY_PRESET_MORADO,
  JELLY_PRESET_FUCSIA,
  JELLY_PRESET_AMARILLO,
  JELLY_PRESET_NARANJA,
} from './useTactileJellyPhysics';
import {CuteTactileCanvas, CuteTactileCanvasRef} from './CuteTactileCanvas';
import {useJellyAsmrAudio, CharacterId} from '../../utils/useJellyAsmrAudio';
import styles from './CuteCharactersStatic.module.css';

export type {CuteCharacterFucsiaAnimatedRef};

export interface CuteCharactersStaticProps {
  className?: string;
  excited?: boolean;
  shy?: boolean;
  reveal?: boolean;
  error?: boolean;
  typing?: boolean;
  typingProgress?: number;
  animateFucsia?: boolean;
  fucsiaRef?: React.Ref<CuteCharacterFucsiaAnimatedRef>;
  passwordLength?: number;
  emailValid?: boolean;
  submitHovered?: boolean;
  rememberChecked?: boolean;
  onReady?: (ready: boolean) => void;
}

/**
 * CuteCharactersStatic
 * Escenario de los 4 personajes agrupados, cada uno construido con su HTML/CSS
 * original (public/4personajes) sin alterar medidas, gradientes ni sombras.
 * Cada personaje tiene respiracion sinusoidal viva con parametros asincronos.
 */
const DESIGN_WIDTH = 640;
const DESIGN_HEIGHT = 705;
const DEFAULT_SCALE = 420 / DESIGN_WIDTH;

const SLOT_JUMP_DELAYS = [0.04, 0.0, 0.08, 0.05];
const SLOT_JUMP_HEIGHTS = [-32, -42, -46, -34];

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

interface CharacterSlot {
  left: number;
  bottom: number;
  zIndex: number;
  scale: number;
  scaleY?: number;
  origin: string;
  character: React.ReactNode;
}

export const CuteCharactersStatic: React.FC<CuteCharactersStaticProps> = ({
  className = '',
  excited = false,
  shy = false,
  reveal = false,
  error = false,
  typing = false,
  typingProgress = 0,
  animateFucsia = true,
  fucsiaRef,
  passwordLength = 0,
  emailValid = false,
  submitHovered = false,
  rememberChecked = false,
  onReady,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const rectRef = useRef<DOMRect | null>(null);
  const lookRef = useRef({x: 0, y: 0});
  const lookRafRef = useRef<number | null>(null);
  const [scale, setScale] = useState(DEFAULT_SCALE);

  const getCachedRect = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return null;
    if (!rectRef.current) {
      rectRef.current = el.getBoundingClientRect();
    }
    return rectRef.current;
  }, []);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(false);
    onReady?.(false);
    const t = setTimeout(() => {
      setReady(true);
      onReady?.(true);
    }, 1950);
    return () => clearTimeout(t);
  }, [onReady]);

  const {
    playCartoonSqueak,
    playCartoonStretch,
    playCartoonBoing,
    playSquish,
    playDroplet,
    playWinkPop,
    playValidationChime,
    playHappyHop,
    playErrorGlitch,
  } = useJellyAsmrAudio();

  // Sonido de entrada de cada salto:
  // Combina exactamente los sonidos de la versión pasada (Squish físico 1.0*mult + Droplet/Bloop Minnaert)
  // sumados al sonido caricaturesco actual (Cartoon Boing elástico)
  const playHopSound = useCallback(
    (character: CharacterId, hopIndex: number) => {
      const mult = hopIndex === 1 ? 0.92 : hopIndex === 3 ? 1.12 : 1.0;

      // 1. Sonidos exactos de la versión pasada (Squish de gel suave + Droplet de agua Minnaert en cada salto)
      playSquish(character, 1.0 * mult);
      playDroplet(character, mult);

      // 2. Sonido actual caricaturesco sumado (Rebote Cartoon Boing elástico)
      playCartoonBoing(character, 0.85 * mult);
    },
    [playSquish, playDroplet, playCartoonBoing]
  );

  // Sincronizacion directa de audio con los 3 aterrizajes agiles de cada personaje al entrar
  useEffect(() => {
    const soundTimers = [
      // Morado (delays: 80ms + landings a 235ms, 568ms, 882ms)
      setTimeout(() => playHopSound('morado', 1), 315),
      setTimeout(() => playHopSound('morado', 2), 650),
      setTimeout(() => playHopSound('morado', 3), 960),
      // Fucsia (delays: 340ms + landings a 235ms, 568ms, 882ms)
      setTimeout(() => playHopSound('fucsia', 1), 575),
      setTimeout(() => playHopSound('fucsia', 2), 910),
      setTimeout(() => playHopSound('fucsia', 3), 1220),
      // Amarillo (delays: 600ms + landings a 235ms, 568ms, 882ms)
      setTimeout(() => playHopSound('amarillo', 1), 835),
      setTimeout(() => playHopSound('amarillo', 2), 1170),
      setTimeout(() => playHopSound('amarillo', 3), 1480),
      // Naranja (delays: 860ms + landings a 235ms, 568ms, 882ms)
      setTimeout(() => playHopSound('naranja', 1), 1095),
      setTimeout(() => playHopSound('naranja', 2), 1430),
      setTimeout(() => playHopSound('naranja', 3), 1740),
    ];
    return () => soundTimers.forEach(clearTimeout);
  }, [playHopSound]);

  const [blinkMorado, setBlinkMorado] = useState(false);
  const [blinkFucsia, setBlinkFucsia] = useState(false);
  const [blinkAmarillo, setBlinkAmarillo] = useState(false);
  const [blinkNaranja, setBlinkNaranja] = useState(false);
  const [winkAmarillo, setWinkAmarillo] = useState(false);

  const effShy = error ? 0 : reveal ? 0 : shy ? 1 : 0;

  // Ciclos de parpadeo biologico asincrono (suspendido cuando estan dormidos)
  useEffect(() => {
    if (effShy === 1) return;

    const setupBlink = (
      setBlink: React.Dispatch<React.SetStateAction<boolean>>,
      minMs: number,
      maxMs: number
    ) => {
      let active = true;
      let timer: ReturnType<typeof setTimeout>;
      let endTimer: ReturnType<typeof setTimeout>;
      const run = () => {
        const delay = minMs + Math.random() * (maxMs - minMs);
        timer = setTimeout(() => {
          if (!active) return;
          setBlink(true);
          endTimer = setTimeout(() => {
            if (active) setBlink(false);
          }, 130);
          run();
        }, delay);
      };
      run();
      return () => {
        active = false;
        clearTimeout(timer);
        clearTimeout(endTimer);
      };
    };

    const cM = setupBlink(setBlinkMorado, 3400, 6200);
    const cF = setupBlink(setBlinkFucsia, 3800, 6800);
    const cA = setupBlink(setBlinkAmarillo, 3200, 5900);
    const cN = setupBlink(setBlinkNaranja, 4000, 7200);

    return () => {
      cM();
      cF();
      cA();
      cN();
    };
  }, [effShy]);

  // Reaccion al validar email con exito
  const prevEmailValidRef = useRef(false);
  useEffect(() => {
    if (emailValid && !prevEmailValidRef.current) {
      playValidationChime();
    }
    prevEmailValidRef.current = !!emailValid;
  }, [emailValid, playValidationChime]);

  // Reaccion al alternar Recordarme (guiño de Amarillo + pop ASMR)
  const prevRememberRef = useRef(rememberChecked);
  useEffect(() => {
    const prevRemember = prevRememberRef.current;
    prevRememberRef.current = rememberChecked;
    if (rememberChecked !== prevRemember) {
      playWinkPop();
      setWinkAmarillo(true);
      const t = setTimeout(() => setWinkAmarillo(false), 280);
      return () => clearTimeout(t);
    }
  }, [rememberChecked, playWinkPop]);

  // Reaccion al error de clave: sonido de error / glitch caricaturesco
  const prevErrorRef = useRef(false);
  useEffect(() => {
    const prevError = prevErrorRef.current;
    prevErrorRef.current = !!error;
    if (error && !prevError) {
      playErrorGlitch();
    }
  }, [error, playErrorGlitch]);

  // Secuencia donde los personajes saltan de alegría al destapar el ojo
  const [isHappyJumping, setIsHappyJumping] = useState(false);
  const prevRevealRef = useRef(reveal);

  useEffect(() => {
    const prevReveal = prevRevealRef.current;
    prevRevealRef.current = reveal;
    if (reveal && !prevReveal) {
      setIsHappyJumping(true);
      playHappyHop();
      const timer = setTimeout(() => {
        setIsHappyJumping(false);
      }, 940);
      return () => clearTimeout(timer);
    }
  }, [reveal, playHappyHop]);

  // Al destapar el ojo de la contraseña, primero saltan de alegria y luego ya se acercaban
  const effExcited = error
    ? 0
    : isHappyJumping
    ? 0
    : reveal
    ? 1
    : excited && !shy
    ? 1
    : 0;

  const effProgress = reveal
    ? 0.75
    : typingProgress;

  const tactileCanvasRef = useRef<CuteTactileCanvasRef>(null);

  const handleRippleTrigger = useCallback(
    (clientX: number, clientY: number, intensity: number) => {
      const rect = getCachedRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      const currentScale = rect.width / DESIGN_WIDTH;
      const stageX = (clientX - rect.left) / currentScale;
      const stageY = (clientY - rect.top) / currentScale;
      tactileCanvasRef.current?.spawnRipple(stageX, stageY, intensity);
    },
    [getCachedRect]
  );

  const handleTouchGlow = useCallback(
    (clientX: number, clientY: number, active: boolean) => {
      const rect = getCachedRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      const currentScale = rect.width / DESIGN_WIDTH;
      const stageX = (clientX - rect.left) / currentScale;
      const stageY = (clientY - rect.top) / currentScale;
      tactileCanvasRef.current?.setTouchGlow(stageX, stageY, active);
    },
    [getCachedRect]
  );

  const handlePressMove = useCallback(
    (clientX: number, clientY: number) => {
      handleTouchGlow(clientX, clientY, true);
    },
    [handleTouchGlow]
  );

  // Morado
  const handleMoradoPressStart = useCallback(
    (clientX: number, clientY: number) => {
      playCartoonSqueak('morado');
      handleTouchGlow(clientX, clientY, true);
    },
    [playCartoonSqueak, handleTouchGlow]
  );

  const handleMoradoStretch = useCallback(
    (progress: number) => {
      playCartoonStretch('morado', progress);
    },
    [playCartoonStretch]
  );

  const handleMoradoPressEnd = useCallback(
    (clientX: number, clientY: number, intensity: number, isTap: boolean) => {
      if (isTap) {
        playCartoonSqueak('morado', 0.85);
      } else {
        playCartoonBoing('morado', intensity);
      }
      handleTouchGlow(clientX, clientY, false);
    },
    [playCartoonSqueak, playCartoonBoing, handleTouchGlow]
  );

  // Naranja
  const naranjaRef = useRef<CuteCharacterNaranjaRef>(null);

  const handleNaranjaPressStart = useCallback(
    (clientX: number, clientY: number) => {
      naranjaRef.current?.poke();
      playCartoonSqueak('naranja');
      handleTouchGlow(clientX, clientY, true);
    },
    [playCartoonSqueak, handleTouchGlow]
  );

  const handleNaranjaStretch = useCallback(
    (progress: number) => {
      playCartoonStretch('naranja', progress);
    },
    [playCartoonStretch]
  );

  const handleNaranjaPressEnd = useCallback(
    (clientX: number, clientY: number, intensity: number, isTap: boolean) => {
      if (isTap) {
        playCartoonSqueak('naranja', 0.85);
      } else {
        playCartoonBoing('naranja', intensity);
      }
      handleTouchGlow(clientX, clientY, false);
    },
    [playCartoonSqueak, playCartoonBoing, handleTouchGlow]
  );

  // Fucsia
  const fucsiaBlushRef = useRef<CuteCharacterFucsiaRef>(null);

  const handleFucsiaPressStart = useCallback(
    (clientX: number, clientY: number) => {
      fucsiaBlushRef.current?.blush();
      playCartoonSqueak('fucsia');
      handleTouchGlow(clientX, clientY, true);
    },
    [playCartoonSqueak, handleTouchGlow]
  );

  const handleFucsiaStretch = useCallback(
    (progress: number) => {
      playCartoonStretch('fucsia', progress);
    },
    [playCartoonStretch]
  );

  const handleFucsiaPressEnd = useCallback(
    (clientX: number, clientY: number, intensity: number, isTap: boolean) => {
      if (isTap) {
        playCartoonSqueak('fucsia', 0.85);
      } else {
        playCartoonBoing('fucsia', intensity);
      }
      handleTouchGlow(clientX, clientY, false);
    },
    [playCartoonSqueak, playCartoonBoing, handleTouchGlow]
  );

  // Amarillo
  const handleAmarilloPressStart = useCallback(
    (clientX: number, clientY: number) => {
      playCartoonSqueak('amarillo');
      handleTouchGlow(clientX, clientY, true);
    },
    [playCartoonSqueak, handleTouchGlow]
  );

  const handleAmarilloStretch = useCallback(
    (progress: number) => {
      playCartoonStretch('amarillo', progress);
    },
    [playCartoonStretch]
  );

  const handleAmarilloPressEnd = useCallback(
    (clientX: number, clientY: number, intensity: number, isTap: boolean) => {
      if (isTap) {
        playCartoonSqueak('amarillo', 0.85);
      } else {
        playCartoonBoing('amarillo', intensity);
      }
      handleTouchGlow(clientX, clientY, false);
    },
    [playCartoonSqueak, playCartoonBoing, handleTouchGlow]
  );

  const moradoNode = (
    <CuteCharacterTactileCage
      config={JELLY_PRESET_MORADO}
      onRippleTrigger={handleRippleTrigger}
      onPressStart={handleMoradoPressStart}
      onPressMove={handlePressMove}
      onStretchProgress={handleMoradoStretch}
      onPressEnd={handleMoradoPressEnd}
    >
      <CharacterMorado typing={typing} error={error} blink={blinkMorado} />
    </CuteCharacterTactileCage>
  );

  const fucsiaNode = (
    <CuteCharacterTactileCage
      config={JELLY_PRESET_FUCSIA}
      onRippleTrigger={handleRippleTrigger}
      onPressStart={handleFucsiaPressStart}
      onPressMove={handlePressMove}
      onStretchProgress={handleFucsiaStretch}
      onPressEnd={handleFucsiaPressEnd}
    >
      <CharacterFucsia
        error={error}
        blink={blinkFucsia}
        animate={animateFucsia && !!fucsiaRef}
        animatedRef={fucsiaRef}
        fucsiaRef={fucsiaBlushRef}
      />
    </CuteCharacterTactileCage>
  );

  const amarilloNode = (
    <CuteCharacterTactileCage
      config={JELLY_PRESET_AMARILLO}
      onRippleTrigger={handleRippleTrigger}
      onPressStart={handleAmarilloPressStart}
      onPressMove={handlePressMove}
      onStretchProgress={handleAmarilloStretch}
      onPressEnd={handleAmarilloPressEnd}
    >
      <CharacterAmarillo
        typing={typing}
        shy={shy && !reveal && !error}
        error={error}
        blink={blinkAmarillo}
        wink={winkAmarillo}
      />
    </CuteCharacterTactileCage>
  );

  const naranjaNode = (
    <CuteCharacterTactileCage
      config={JELLY_PRESET_NARANJA}
      onRippleTrigger={handleRippleTrigger}
      onPressStart={handleNaranjaPressStart}
      onPressMove={handlePressMove}
      onStretchProgress={handleNaranjaStretch}
      onPressEnd={handleNaranjaPressEnd}
    >
      <CharacterNaranja
        ref={naranjaRef}
        typing={typing}
        error={error}
        blink={blinkNaranja}
      />
    </CuteCharacterTactileCage>
  );

  const characterSlots: CharacterSlot[] = [
    {
      left: 144.375,
      bottom: 0,
      zIndex: 10,
      scale: 1.04534,
      scaleY: 1.5,
      origin: 'bottom right',
      character: moradoNode,
    },
    {
      left: 294,
      bottom: 30,
      zIndex: 20,
      scale: 1,
      origin: 'bottom left',
      character: fucsiaNode,
    },
    {
      left: 440,
      bottom: 35,
      zIndex: 60,
      scale: 1.12,
      origin: 'bottom left',
      character: amarilloNode,
    },
    {
      left: -50,
      bottom: 30.56,
      zIndex: 40,
      scale: 1.408,
      scaleY: 1.472,
      origin: 'bottom left',
      character: naranjaNode,
    },
  ];

  const overrideLook = useMemo(
    () =>
      submitHovered
        ? {x: 0.35, y: 0.65}
        : reveal
        ? {x: 0.65, y: 0.15}
        : excited
        ? {x: 0.65, y: -0.1}
        : !ready
        ? {x: 0, y: 0}
        : null,
    [submitHovered, reveal, excited, ready]
  );

  const overrideLookRef = useRef(overrideLook);

  const applyLookVars = useCallback((x: number, y: number) => {
    const stageEl = stageRef.current;
    if (!stageEl) return;
    stageEl.style.setProperty('--look-x', x.toFixed(3));
    stageEl.style.setProperty('--look-y', y.toFixed(3));
  }, []);

  useEffect(() => {
    overrideLookRef.current = overrideLook;
    if (overrideLook) {
      applyLookVars(overrideLook.x, overrideLook.y);
    } else {
      applyLookVars(lookRef.current.x, lookRef.current.y);
    }
  }, [applyLookVars, overrideLook]);

  useEffect(() => {
    let pendingX = 0;
    let pendingY = 0;

    const flushLook = () => {
      lookRafRef.current = null;
      const rect = getCachedRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      const x = Math.max(-1, Math.min(1, ((pendingX - rect.left) / rect.width) * 2 - 1));
      const y = Math.max(-1, Math.min(1, ((pendingY - rect.top) / rect.height) * 2 - 1));
      lookRef.current = {x, y};
      if (!overrideLookRef.current) {
        applyLookVars(x, y);
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      pendingX = e.clientX;
      pendingY = e.clientY;
      if (lookRafRef.current === null) {
        lookRafRef.current = requestAnimationFrame(flushLook);
      }
    };

    const invalidateRect = () => {
      rectRef.current = null;
    };

    window.addEventListener('pointermove', handlePointerMove, {passive: true});
    window.addEventListener('resize', invalidateRect, {passive: true});
    window.addEventListener('scroll', invalidateRect, {passive: true, capture: true});

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('resize', invalidateRect);
      window.removeEventListener('scroll', invalidateRect, true);
      if (lookRafRef.current !== null) {
        cancelAnimationFrame(lookRafRef.current);
        lookRafRef.current = null;
      }
    };
  }, [applyLookVars, getCachedRect]);

  useIsomorphicLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;

    const update = () => {
      rectRef.current = null;
      const width = el.clientWidth;
      if (width > 0) {
        setScale(width / DESIGN_WIDTH);
      }
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={wrapRef}
      className={`relative w-full select-none pointer-events-none ${className}`}
      style={{
        height: DESIGN_HEIGHT * scale,
        overflow: 'visible',
        zIndex: 30,
      }}
    >
      <div
        ref={stageRef}
        className="absolute top-0 left-0 pointer-events-none"
        style={{
          width: DESIGN_WIDTH,
          height: DESIGN_HEIGHT,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
          overflow: 'visible',
          zIndex: 30,
          ['--dir']: 1,
          ['--look-x']: overrideLook ? overrideLook.x : 0,
          ['--look-y']: overrideLook ? overrideLook.y : 0,
          ['--shy']: effShy,
          ['--excited']: effExcited,
          ['--typing']: typing ? 1 : 0,
          ['--typing-progress']: effProgress,
        } as React.CSSProperties}
      >
        {characterSlots.map((slot, index) => {
          const caravanClass =
            index === 0
              ? styles.hopMorado
              : index === 1
              ? styles.hopFucsia
              : index === 2
              ? styles.hopAmarillo
              : styles.hopNaranja;

          return (
            <div
              key={index}
              className="absolute pointer-events-auto"
              style={{
                left: slot.left,
                bottom: slot.bottom,
                zIndex: slot.zIndex,
                transform: `scale(${slot.scale}, ${slot.scaleY ?? slot.scale})`,
                transformOrigin: slot.origin,
              } as React.CSSProperties}
            >
              <div className={caravanClass}>
                <div
                  className={isHappyJumping ? styles.happyJump : ''}
                  style={{
                    ['--jump-delay']: `${SLOT_JUMP_DELAYS[index]}s`,
                    ['--jump-height']: `${SLOT_JUMP_HEIGHTS[index]}px`,
                  } as React.CSSProperties}
                >
                  {slot.character}
                </div>
              </div>
            </div>
          );
        })}
        <CuteTactileCanvas
          ref={tactileCanvasRef}
          width={DESIGN_WIDTH}
          height={DESIGN_HEIGHT}
        />
      </div>
    </div>
  );
};

