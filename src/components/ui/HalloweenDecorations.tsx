'use client';
import React from 'react';
import { motion } from 'motion/react';
import { useSeasonalEventActive } from '../../utils/seasonalEvents';

/**
 * Compuerta estacional: todo componente hijo solo se renderiza cuando su temporada está activa.
 */
const HalloweenGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isHalloweenActive = useSeasonalEventActive('halloween');
  if (!isHalloweenActive) return null;
  return <>{children}</>;
};

/**
 * Witch hat icon to overlay on the avatar
 */
export const WitchHat: React.FC<{ className?: string }> = ({ className = '' }) => (
  <HalloweenGate>
    <div className={`pointer-events-none select-none ${className}`}>
      <img
        src="/images/halloween/witch-hat.webp"
        alt="Sombrero de bruja"
        className="block w-full h-auto max-w-none origin-bottom"
      />
    </div>
  </HalloweenGate>
);

/**
 * Bat flying over the AFINAPP logo (optimized asset from user image)
 */
export const LogoBat: React.FC<{ className?: string }> = ({ className = '' }) => (
  <HalloweenGate>
    <div className={`pointer-events-none select-none ${className} animate-[batEntrance_0.9s_cubic-bezier(0.22,1,0.36,1)_0.4s_both]`}>
      <div className="origin-bottom animate-[batHeaderIdle_4.2s_ease-in-out_1.3s_infinite]">
        <img
          src="/images/halloween/bat-header.webp"
          alt="Murciélago"
          className="block w-full h-auto max-w-none drop-shadow-xs origin-bottom"
        />
      </div>
    </div>
  </HalloweenGate>
);

/**
 * Optimized spider hanging on thread from letter
 */
export const HangingSpider: React.FC<{
  threadHeight?: string;
  className?: string;
  spiderWidth?: string;
}> = ({
  threadHeight = 'h-7',
  className = '',
  spiderWidth = 'w-5'
}) => (
  <HalloweenGate>
    <div
      className={`flex flex-col items-center origin-top pointer-events-none select-none ${className} animate-[spiderSwing_3.8s_ease-in-out_1.15s_both_infinite]`}
    >
      {/* El hilo crece desde la P y empuja a la araña hacia abajo */}
      <motion.div
        className="overflow-hidden"
        initial={{ height: 0 }}
        animate={{ height: 'auto' }}
        transition={{ delay: 0.25, duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className={`w-[1.2px] ${threadHeight} bg-[#30122c] dark:bg-purple-200/80`} />
      </motion.div>
      {/* La araña sale de la P y luego mantiene un balanceo propio */}
      <div className="origin-top animate-[spiderPopIn_0.55s_ease-out_0.45s_both]">
        <img
          src="/images/halloween/spider-body.webp"
          alt="Arañita"
          className={`${spiderWidth} h-auto -mt-[1px] max-w-none select-none drop-shadow-xs origin-top animate-[spiderBodySwing_2.6s_ease-in-out_1.15s_both_infinite]`}
        />
      </div>
    </div>
  </HalloweenGate>
);

/**
 * Corner Spiderweb (for header top corners)
 */
export const SpiderWebCorner: React.FC<{ position?: 'left' | 'right'; className?: string }> = ({ position = 'left', className = '' }) => {
  const isLeft = position === 'left';
  return (
    <HalloweenGate>
      <img
        src="/images/halloween/spider-web.webp"
        alt="Telaraña"
        className={`pointer-events-none select-none z-0 ${isLeft ? '' : 'scale-x-[-1]'} ${className}`}
      />
    </HalloweenGate>
  );
};

/**
 * Bat resting on top-right of the "Evaluar mi voz" button (optimized asset from user image)
 */
export const FabBatOnWeb: React.FC<{ className?: string }> = ({ className = '' }) => (
  <HalloweenGate>
    <div className={`absolute -top-5 sm:-top-5.5 -right-1 sm:-right-2 w-14 sm:w-16 pointer-events-none z-30 select-none ${className}`}>
      <div className="origin-bottom animate-[fabBatIdle_7.5s_ease-in-out_infinite]">
        <img
          src="/images/halloween/bat-eval-nofeet.webp"
          alt="Murciélago evaluador"
          className="block w-full h-auto max-w-none drop-shadow-md origin-bottom"
        />
      </div>
    </div>
  </HalloweenGate>
);

/**
 * Spiderweb hanging under the streak, hearts and zen header buttons (optimized asset from user image)
 */
export const HeaderButtonsSpiderWeb: React.FC<{ className?: string }> = ({ className = '' }) => (
  <HalloweenGate>
    <img
      src="/images/halloween/web-header-buttons.webp"
      alt="Telaraña de botones"
      className={`absolute top-[2px] left-0 w-full h-auto pointer-events-none select-none z-0 ${className}`}
    />
  </HalloweenGate>
);

/**
 * Telaraña blanca para el botón "Evaluar mi voz" (FAB de Academia).
 * Reutiliza el webp de la esquina: espejado, rotado y filtrado a blanco.
 */
export const EvalFabSpiderWeb: React.FC<{ className?: string }> = ({ className = '' }) => (
  <HalloweenGate>
    <img
      src="/images/halloween/spider-web.webp"
      alt=""
      aria-hidden="true"
      className={`pointer-events-none select-none ${className}`}
      style={{
        filter: 'brightness(0) invert(1)',
        opacity: 1,
        // Espejo horizontal primero y luego giro: el hub queda arriba a la derecha
        // y los hilos barren hacia abajo-izquierda, al contrario que la red del corner.
        transform: 'rotate(-50deg) scaleX(-1)',
      }}
    />
  </HalloweenGate>
);

