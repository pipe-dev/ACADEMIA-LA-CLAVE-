'use client';
import React, { useEffect, useState } from 'react';
import { useSeasonalEventActive } from '../../utils/seasonalEvents';
import { isTourPendingOrActive } from '../../utils/tour';
import { DeerBody, DeerLeg, SleighBody, WavingArm } from './santa3d';

/** Al reemplazar el audio hay que subir `v`: los celulares guardan el anterior hasta una semana. */
const VOICE_URL = '/sounds/santa_feliz_navidad.mp3?v=2';
/** Duración del paseo si no se conoce la del audio (sin conexión). */
const FALLBACK_RIDE_S = 7.6;
const GESTURES = ['pointerup', 'click', 'keydown'] as const;

/** Posición de cada reno, del más cercano al trineo al que guía. */
const REINDEER_X = [178, 262, 346];
/** Patas: [izquierda px, trasera, lejana, retraso del galope s]. Las lejanas se dibujan detrás del cuerpo. */
const LEGS: ReadonlyArray<readonly [number, boolean, boolean, number]> = [
  [26, true, true, -0.08], [76, false, true, -0.44], [17, true, false, 0], [66, false, false, -0.36],
];
/** Chispas doradas que deja el trineo: [izquierda, arriba, tamaño, retraso s]. */
const SPARKS = [[-26, 96, 14, 0], [-52, 122, 9, -0.5], [-14, 142, 10, -0.9], [-70, 88, 8, -1.3], [-40, 60, 9, -0.3], [-88, 116, 11, -1.1]];

const Reindeer: React.FC<{ index: number }> = ({ index }) => {
  const legs = (far: boolean) =>
    LEGS.filter((leg) => leg[2] === far).map(([left, hind, , delay]) => (
      <svg
        key={left}
        viewBox="0 0 30 60"
        className={`${hind ? 'deer-leg-hind' : 'deer-leg-front'} absolute top-[84px] w-[27px] h-[54px]`}
        style={{ left, animationDelay: `${delay - index * 0.21}s` }}
      >
        <DeerLeg far={far} hind={hind} />
      </svg>
    ));
  return (
    <div className="deer-gallop absolute top-[22px] w-[130px] h-[140px]" style={{ left: REINDEER_X[index], animationDelay: `${-index * 0.21}s` }}>
      {legs(true)}
      <svg viewBox="0 0 130 130" className="absolute inset-x-0 top-0 w-[130px] h-[130px] overflow-visible">
        <DeerBody redNose={index === REINDEER_X.length - 1} />
      </svg>
      {legs(false)}
    </div>
  );
};

/** El trineo completo, 480 x 190. Cada pieza móvil es su propia capa: solo se mueve, no se vuelve a dibujar. */
export const SleighScene: React.FC = () => (
  <>
    {SPARKS.map(([left, top, size, delay]) => (
      <svg key={left} viewBox="0 0 24 24" className="sleigh-spark absolute" style={{ left, top, width: size, height: size, animationDelay: `${delay}s` }}>
        <path d="M12 0 L14.6 9.4 L24 12 L14.6 14.6 L12 24 L9.4 14.6 L0 12 L9.4 9.4 Z" fill="#fbbf24" />
        <circle cx="12" cy="12" r="3" fill="#fffbe0" />
      </svg>
    ))}
    {REINDEER_X.map((x, index) => (
      <Reindeer key={x} index={index} />
    ))}
    {/* Riendas */}
    <svg viewBox="0 0 480 190" className="absolute inset-0 w-full h-full">
      <path d="M156 124 Q196 128 234 98 Q280 124 318 98 Q364 124 402 98" fill="none" stroke="#4a1a0a" strokeWidth="3.4" strokeLinecap="round" />
      <path d="M156 123 Q196 127 234 97 Q280 123 318 97 Q364 123 402 97" fill="none" stroke="#c4622f" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
    <svg viewBox="0 0 190 190" className="absolute left-0 top-0 w-[190px] h-[190px] overflow-visible">
      <SleighBody />
    </svg>
    <svg viewBox="0 0 60 70" className="santa-wave absolute left-[116px] top-[42px] w-[60px] h-[70px] overflow-visible">
      <WavingArm />
    </svg>
  </>
);

/**
 * En Navidad, Papá Noel cruza en trineo de izquierda a derecha con el primer toque del usuario en la app.
 * Se espera al toque porque antes el navegador no deja sonar nada: así el trineo y el saludo empiezan juntos
 * y el paseo dura lo que dure el audio. Si hay recorrido guiado, espera al primer toque después de él.
 * Los adornos de temporada se ven siempre, también con las animaciones del sistema desactivadas (decisión del producto).
 */
export const SantaSleigh: React.FC = () => {
  const isChristmas = useSeasonalEventActive('navidad');
  const [rideSeconds, setRideSeconds] = useState<number | null>(null);

  useEffect(() => {
    if (!isChristmas) return;
    const voice = new Audio(VOICE_URL);
    voice.preload = 'auto';
    let alive = true;
    let starting = false;

    const stopListening = () => GESTURES.forEach((type) => window.removeEventListener(type, handleGesture, true));
    const ride = () => {
      if (!alive) return;
      stopListening();
      setRideSeconds(Number.isFinite(voice.duration) ? voice.duration + 0.3 : FALLBACK_RIDE_S);
    };
    const handleGesture = () => {
      if (starting || isTourPendingOrActive('academia')) return;
      starting = true;
      voice.play().then(ride).catch((err: unknown) => {
        // Este gesto no bastó para dar permiso de sonido: se espera al siguiente. Con cualquier otro fallo pasa sin voz
        if (err instanceof DOMException && err.name === 'NotAllowedError') starting = false;
        else ride();
      });
    };
    const silence = () => voice.pause();
    const handleVisibility = () => {
      if (document.hidden) silence();
    };

    GESTURES.forEach((type) => window.addEventListener(type, handleGesture, true));
    // Con el micrófono abierto la voz se colaría en la afinación
    window.addEventListener('laclave-mic-opening', silence);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      alive = false;
      stopListening();
      window.removeEventListener('laclave-mic-opening', silence);
      document.removeEventListener('visibilitychange', handleVisibility);
      silence();
    };
  }, [isChristmas]);

  if (rideSeconds === null) return null;

  return (
    <div aria-hidden="true" className="fixed inset-x-0 top-[24%] z-[310] pointer-events-none select-none">
      <div
        className="sleigh-ride relative w-[480px] h-[190px]"
        style={{ animationDuration: `${rideSeconds}s` }}
        onAnimationEnd={(e) => {
          if (e.target === e.currentTarget) setRideSeconds(null);
        }}
      >
        <div className="sleigh-bob absolute inset-0">
          <div className="absolute left-[96px] bottom-full mb-2 px-3.5 py-2 rounded-2xl rounded-bl-none bg-white border-2 border-[#d62839] text-[#b91c2c] font-heading font-extrabold text-sm leading-tight whitespace-nowrap shadow-lg">
            ¡Jo, jo, jo!
            <br />
            ¡Feliz Navidad!
          </div>
          <SleighScene />
        </div>
      </div>
    </div>
  );
};
