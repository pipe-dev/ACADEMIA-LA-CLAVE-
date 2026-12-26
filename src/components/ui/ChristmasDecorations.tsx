'use client';
import React from 'react';
import { useSeasonalEventActive } from '../../utils/seasonalEvents';

/** Compuerta estacional: solo dibuja mientras la temporada de Navidad está activa. */
const ChristmasGate: React.FC<{ children: React.ReactNode }> = ({ children }) =>
  useSeasonalEventActive('navidad') ? <>{children}</> : null;

const WAVES = [0, 1, 2, 3];
const BULBS_PER_WAVE = 6;
/** Grupo de parpadeo de cada bombilla, barajado a mano para que las vecinas no coincidan. */
const BLINK_GROUP = [0, 3, 1, 4, 2, 5, 3, 0, 5, 2, 4, 1, 2, 4, 0, 5, 1, 3, 5, 1, 3, 0, 4, 2];
/** [duración s, retraso s] de cada grupo: sin múltiplos comunes, la combinación no se repite a la vista. */
const BLINK_TIMING: ReadonlyArray<readonly [number, number]> = [
  [3.1, 0], [4.3, -1.9], [3.7, -2.6], [5.3, -0.8], [2.9, -1.3], [4.7, -3.4],
];
const BULB_COLORS = [
  { off: '#8f1d2a', lit: '#ff3347' },
  { off: '#17603a', lit: '#22e06f' },
];

/** Dibuja las bombillas de una onda; con `group`, solo el brillo de las que parpadean juntas. */
const WaveBulbs: React.FC<{ wave: number; group?: number }> = ({ wave, group }) => (
  <>
    {Array.from({ length: BULBS_PER_WAVE }, (_, i) => {
      const id = wave * BULBS_PER_WAVE + i;
      if (group !== undefined && BLINK_GROUP[id] !== group) return null;
      const t = (i + 0.5) / BULBS_PER_WAVE;
      const x = t * 100;
      const y = 1 + 2 * t * (1 - t) * 33;
      const color = BULB_COLORS[id % 2];
      return group === undefined ? (
        <g key={id}>
          <rect x={x - 1.4} y={y - 0.6} width="2.8" height="2.8" rx="0.6" fill="#475569" />
          <ellipse cx={x} cy={y + 5} rx="2.6" ry="3.6" fill={color.off} />
        </g>
      ) : (
        <g key={id}>
          <circle cx={x} cy={y + 5} r="7" fill={color.lit} opacity="0.22" />
          <circle cx={x} cy={y + 5} r="4.8" fill={color.lit} opacity="0.3" />
          <ellipse cx={x} cy={y + 5} rx="2.6" ry="3.6" fill={color.lit} />
          <ellipse cx={x - 0.8} cy={y + 3.8} rx="0.7" ry="1.2" fill="#fff" opacity="0.85" />
        </g>
      );
    })}
  </>
);

const WAVE_SVG_CLASS = 'block w-1/4 h-auto overflow-visible';

/**
 * Papá Noel sale por la derecha de la cabecera, la recorre colgando cuatro ondas de luces y se esconde al terminar.
 * Las luces se quedan y parpadean por grupos: seis capas que solo cambian de opacidad, para no cargar el teléfono.
 */
export const SantaLightsGarland: React.FC = () => (
  <ChristmasGate>
    <div aria-hidden="true" className="absolute top-full inset-x-0 pointer-events-none select-none">
      <div className="lights-unroll absolute top-0 inset-x-0">
        <div className="flex">
          {WAVES.map((wave) => (
            <svg key={wave} viewBox="0 0 100 32" className={WAVE_SVG_CLASS}>
              <path d="M0 0 Q50 34 100 0" fill="none" stroke="#1f5136" strokeWidth="1.1" />
              <WaveBulbs wave={wave} />
            </svg>
          ))}
        </div>
        {BLINK_TIMING.map(([duration, delay], group) => (
          <div
            key={group}
            className="light-blink absolute inset-0 flex"
            style={{ animationDuration: `${duration}s`, animationDelay: `${delay}s` }}
          >
            {WAVES.map((wave) => (
              <svg key={wave} viewBox="0 0 100 32" className={WAVE_SVG_CLASS}>
                <WaveBulbs wave={wave} group={group} />
              </svg>
            ))}
          </div>
        ))}
      </div>

      <div className="santa-travel absolute top-0 inset-x-0">
        <div className="ml-auto w-16 h-[76px] overflow-hidden">
          <div className="santa-peek w-full origin-top">
            {/* Dibujado de pie y girado 180°: el cuerpo queda arriba y el gorro cuelga */}
            <svg viewBox="0 0 64 72" className="block w-full h-auto rotate-180">
              {/* Abrigo */}
              <path d="M10 72 Q10 54 32 54 Q54 54 54 72 Z" fill="#d62839" />
              <rect x="28" y="56" width="8" height="16" fill="#fff" />
              {/* Cara */}
              <ellipse cx="32" cy="36" rx="15" ry="14" fill="#ffd9bd" />
              <circle cx="22" cy="40" r="3" fill="#ff9d8a" opacity="0.75" />
              <circle cx="42" cy="40" r="3" fill="#ff9d8a" opacity="0.75" />
              {/* Barba y bigote */}
              <path d="M16 38 Q15 62 32 64 Q49 62 48 38 Q44 45 32 43 Q20 45 16 38 Z" fill="#fff" stroke="#e2e8f0" strokeWidth="0.8" />
              <path d="M32 43 Q26 39 20 44 Q26 49 32 45 Q38 49 44 44 Q38 39 32 43 Z" fill="#fff" stroke="#cbd5e1" strokeWidth="0.8" />
              <path d="M28.5 49 Q32 53 35.5 49 Z" fill="#b4232f" />
              <circle cx="32" cy="40" r="2.8" fill="#f28b74" />
              {/* Ojos */}
              <g className="santa-blink">
                <circle cx="26" cy="34" r="2" fill="#2b1a12" />
                <circle cx="38" cy="34" r="2" fill="#2b1a12" />
              </g>
              {/* Gorro */}
              <path d="M16 27 Q20 7 41 8 Q49 11 50 17 Q44 15 44 18 Q48 22 48 27 Z" fill="#d62839" />
              <rect x="13" y="23.5" width="38" height="7.5" rx="3.75" fill="#fff" stroke="#e2e8f0" strokeWidth="0.8" />
              <circle cx="50" cy="19" r="4.5" fill="#fff" stroke="#e2e8f0" strokeWidth="0.8" />
              {/* Guantes agarrados al borde */}
              <circle cx="9" cy="65" r="5.5" fill="#2f855a" />
              <circle cx="55" cy="65" r="5.5" fill="#2f855a" />
            </svg>
          </div>
        </div>
      </div>
    </div>
  </ChristmasGate>
);

/** [izquierda %, arriba %, tamaño px, duración s, retraso s]. Fijas para que no salten entre renders. */
const STARS: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [4, 24, 9, 3.4, 0], [9, 78, 6, 4.1, 1.7], [15, 8, 7, 3.8, 2.4], [24, 52, 10, 4.6, 0.8],
  [27, 14, 6, 3.2, 3.1], [35, 6, 8, 4.3, 1.2], [42, 84, 6, 3.6, 2.8], [49, 40, 10, 4.8, 0.3],
  [52, 10, 6, 3.5, 2], [61, 6, 7, 4.2, 3.4], [68, 86, 6, 3.9, 0.6], [75, 48, 10, 4.4, 2.2],
  [79, 12, 7, 3.3, 1], [88, 5, 6, 4.5, 2.6], [93, 80, 7, 3.7, 1.4], [96, 30, 9, 4, 3],
];

/** Estrellas cálidas que se encienden y apagan detrás de los botones de la barra inferior. */
export const WarmStarLights: React.FC = () => (
  <ChristmasGate>
    <div aria-hidden="true" className="absolute inset-0 -z-20 rounded-t-3xl overflow-hidden pointer-events-none">
      {STARS.map(([left, top, size, duration, delay]) => (
        <svg
          key={left}
          viewBox="0 0 24 24"
          className="star-light absolute -translate-x-1/2 text-amber-500 dark:text-amber-300"
          style={{ left: `${left}%`, top: `${top}%`, width: size, height: size, animationDuration: `${duration}s`, animationDelay: `${delay}s` }}
        >
          <circle cx="12" cy="12" r="11" fill="#fbbf24" opacity="0.28" />
          <path d="M12 0 L14.6 9.4 L24 12 L14.6 14.6 L12 24 L9.4 14.6 L0 12 L9.4 9.4 Z" fill="currentColor" />
        </svg>
      ))}
    </div>
  </ChristmasGate>
);
