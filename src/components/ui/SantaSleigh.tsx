'use client';
import React, { useEffect, useRef, useState } from 'react';
import { useSeasonalEventActive } from '../../utils/seasonalEvents';
import { isTourPendingOrActive } from '../../utils/tour';

/** Al reemplazar el audio hay que subir `v`: los celulares guardan el anterior hasta una semana. */
const VOICE_URL = '/sounds/santa_feliz_navidad.mp3?v=2';
const GESTURES = ['pointerup', 'click', 'keydown'] as const;

const REINDEER_X = [136, 200, 264];

/** Patas en una de las dos posturas del galope; se alternan por opacidad, sin redibujar el trineo. */
const Legs: React.FC<{ stretched: boolean }> = ({ stretched }) => (
  <svg
    viewBox="0 0 340 120"
    className={`sleigh-legs ${stretched ? '' : 'sleigh-legs-alt'} absolute inset-0 w-full h-full`}
    fill="none"
    stroke="#7a4a26"
    strokeWidth="4"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {REINDEER_X.map((x) => (
      <path
        key={x}
        d={
          stretched
            ? `M${x + 6} 80 l-9 8 l-8 8 M${x + 11} 81 l-6 11 l-9 6 M${x + 35} 80 l10 7 l9 6 M${x + 30} 81 l9 11 l9 3`
            : `M${x + 6} 80 l4 10 l-5 9 M${x + 11} 81 l7 9 l-3 9 M${x + 35} 80 l-3 11 l-7 6 M${x + 30} 81 l3 10 l-4 9`
        }
      />
    ))}
  </svg>
);

const Reindeer: React.FC<{ x: number; redNose: boolean }> = ({ x, redNose }) => (
  <g transform={`translate(${x} 0)`}>
    <path d="M2 68 l-6 -5 l2 8 Z" fill="#f5e6d3" />
    <ellipse cx="20" cy="72" rx="20" ry="11" fill="#9a6236" />
    <path d="M28 70 Q34 60 36 48 L47 52 Q46 68 38 78 Z" fill="#9a6236" />
    <ellipse cx="18" cy="78" rx="12" ry="4" fill="#c48f5e" />
    <path d="M37 40 Q30 33 32 22 M33 31 l-6 -4 M42 39 Q41 30 47 22 M43 31 l7 -2" fill="none" stroke="#6b4a2f" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M36 44 l-9 -2 l7 7 Z" fill="#7a4a26" />
    <ellipse cx="44" cy="47" rx="10" ry="7.5" fill="#a96d3e" />
    <ellipse cx="52" cy="50" rx="6" ry="4.6" fill="#c48f5e" />
    <circle cx="45" cy="45" r="1.7" fill="#2b1a12" />
    {redNose && <circle cx="57.5" cy="48.5" r="6" fill="#ff3347" opacity="0.3" />}
    <circle cx="57.5" cy="48.5" r={redNose ? 3.4 : 2.2} fill={redNose ? '#ff3347' : '#3b2417'} />
    <path d="M31 60 Q38 68 45 63" fill="none" stroke="#d62839" strokeWidth="4" strokeLinecap="round" />
    <circle cx="38" cy="68" r="2.6" fill="#fbbf24" />
    <path d="M14 62 Q18 72 15 83" fill="none" stroke="#d62839" strokeWidth="3" />
  </g>
);

const SleighDrawing: React.FC = () => (
  <svg viewBox="0 0 340 120" className="absolute inset-0 w-full h-full">
    {/* Saco de regalos */}
    <path d="M12 66 Q2 36 22 30 Q42 28 42 66 Z" fill="#8a5a33" />
    <rect x="12" y="20" width="14" height="13" rx="2" fill="#2f855a" />
    <path d="M19 20 v13 M12 26 h14" stroke="#fbbf24" strokeWidth="2" />
    <rect x="28" y="24" width="10" height="10" rx="2" fill="#4648d4" />
    <path d="M33 24 v10" stroke="#fff" strokeWidth="2" />
    {/* Papá Noel */}
    <path d="M40 76 Q38 46 58 46 Q78 46 78 76 Z" fill="#d62839" />
    <path d="M40 66 h38 v5 h-38 Z" fill="#1f2937" />
    <rect x="56" y="65" width="8" height="7" rx="1.5" fill="#fbbf24" />
    <ellipse cx="61" cy="36" rx="11" ry="10.5" fill="#ffd9bd" />
    <path d="M50 37 Q48 56 63 57 Q76 55 73 38 Q68 43 62 41 Q55 43 50 37 Z" fill="#fff" stroke="#e2e8f0" strokeWidth="0.7" />
    <path d="M61 46 Q65 50 69 46 Z" fill="#b4232f" />
    <circle cx="60" cy="34" r="1.5" fill="#2b1a12" />
    <circle cx="68" cy="34" r="1.5" fill="#2b1a12" />
    <circle cx="65" cy="38.5" r="2.3" fill="#f28b74" />
    <path d="M50 29 Q50 12 36 14 Q30 16 29 23 Q38 18 40 24 Q46 24 72 29 Q68 13 50 14 Z" fill="#d62839" />
    <rect x="47" y="25" width="28" height="6" rx="3" fill="#fff" stroke="#e2e8f0" strokeWidth="0.7" />
    <circle cx="29" cy="24" r="4" fill="#fff" stroke="#e2e8f0" strokeWidth="0.7" />
    {/* Riendas */}
    <path d="M92 60 Q120 72 150 64 Q184 72 214 64 Q248 72 278 64" fill="none" stroke="#7c2d12" strokeWidth="1.6" />
    <path d="M66 54 Q78 62 90 59" fill="none" stroke="#d62839" strokeWidth="8" strokeLinecap="round" />
    <circle cx="92" cy="59" r="5" fill="#2f855a" />
    {/* Trineo */}
    <path d="M4 58 Q2 50 10 52 Q16 66 40 68 L84 68 Q98 68 100 54 Q110 54 107 68 Q102 92 80 92 L28 92 Q8 90 4 58 Z" fill="#b91c2c" />
    <path d="M9 62 Q16 76 40 76 L84 76 Q100 76 104 62" fill="none" stroke="#fbbf24" strokeWidth="2.6" />
    <path d="M32 92 v10 M76 92 v10" stroke="#b7791f" strokeWidth="3.4" />
    <path d="M10 102 H100 Q116 102 115 88" fill="none" stroke="#d69e2e" strokeWidth="4" strokeLinecap="round" />
    {REINDEER_X.map((x, i) => (
      <Reindeer key={x} x={x} redNose={i === REINDEER_X.length - 1} />
    ))}
  </svg>
);

/**
 * Al abrir la app en Navidad, Papá Noel cruza en trineo de izquierda a derecha y saluda; las luces de la cabecera
 * empiezan cuando se va (retraso en globals.css). Si hay recorrido guiado, sale al terminarlo.
 * Los adornos de temporada se ven siempre, también con las animaciones del sistema desactivadas (decisión del producto).
 */
export const SantaSleigh: React.FC = () => {
  const isChristmas = useSeasonalEventActive('navidad');
  const [ride, setRide] = useState<'waiting' | 'riding' | 'done'>(() =>
    isTourPendingOrActive('academia') ? 'waiting' : 'riding'
  );
  const stopWaitingRef = useRef<() => void>(() => {});
  const hasStarted = isChristmas && ride !== 'waiting';

  useEffect(() => {
    if (ride !== 'waiting') return;
    const start = () => setRide('riding');
    window.addEventListener('laclave_tour_section_completed', start, { once: true });
    return () => window.removeEventListener('laclave_tour_section_completed', start);
  }, [ride]);

  useEffect(() => {
    if (!hasStarted) return;
    const voice = new Audio(VOICE_URL);
    voice.preload = 'auto';
    let isWaiting = true;
    let isStarting = false;

    const stopWaiting = () => {
      isWaiting = false;
      GESTURES.forEach((type) => window.removeEventListener(type, speak, true));
    };
    // Sin ningún toque previo el navegador puede no dejar sonar: entonces saluda al primer toque, si el trineo sigue pasando
    const speak = () => {
      if (!isWaiting || isStarting || document.hidden) return;
      isStarting = true;
      voice.play().then(stopWaiting).catch(() => { isStarting = false; });
    };
    const silence = () => voice.pause();
    const handleVisibility = () => {
      if (document.hidden) silence();
    };

    stopWaitingRef.current = stopWaiting;
    GESTURES.forEach((type) => window.addEventListener(type, speak, true));
    speak();
    // Con el micrófono abierto la voz se colaría en la afinación
    window.addEventListener('laclave-mic-opening', silence);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      stopWaiting();
      window.removeEventListener('laclave-mic-opening', silence);
      document.removeEventListener('visibilitychange', handleVisibility);
      silence();
    };
  }, [hasStarted]);

  if (!isChristmas || ride !== 'riding') return null;

  return (
    <div aria-hidden="true" className="fixed inset-x-0 top-[24%] z-[310] pointer-events-none select-none">
      <div
        className="sleigh-ride relative w-[320px] h-[113px]"
        onAnimationEnd={(e) => {
          if (e.target !== e.currentTarget) return;
          // Si la voz ya empezó, termina aunque el trineo se haya ido
          stopWaitingRef.current();
          setRide('done');
        }}
      >
        <div className="sleigh-bob absolute inset-0">
          <div className="absolute left-[46px] bottom-full mb-1 px-3.5 py-2 rounded-2xl rounded-bl-none bg-white border-2 border-[#d62839] text-[#b91c2c] font-heading font-extrabold text-sm leading-tight whitespace-nowrap shadow-lg">
            ¡Jo, jo, jo!
            <br />
            ¡Feliz Navidad!
          </div>
          <Legs stretched />
          <Legs stretched={false} />
          <SleighDrawing />
        </div>
      </div>
    </div>
  );
};
