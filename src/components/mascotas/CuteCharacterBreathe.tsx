'use client';

import React from 'react';
import styles from './CuteCharacterBreathe.module.css';

export interface CuteCharacterBreatheProps {
  children: React.ReactNode;
  breathDuration?: number; // Tiempo del ciclo de inhalacion/exhalacion en segundos
  swayDuration?: number;   // Tiempo del ciclo de bamboleo lateral en segundos
  delay?: number;          // Desfase inicial de inicio para asincronia
  scaleYDelta?: number;    // Amplitud de expansion vertical
  scaleXDelta?: number;    // Amplitud de contraccion horizontal (conservacion de volumen)
  skewDelta?: number;      // Amplitud de inclinacion organica en grados
  yDelta?: number;         // Micro-elevacion durante la inhalacion en pixeles
  className?: string;
  style?: React.CSSProperties;
}

/**
 * CuteCharacterBreathe
 * Componente envoltorio de animacion de respiracion organica para mascotas.
 * Ejecuta deformaciones sinusoidales (Lissajous) en GPU CSS sin consumo JS por frame.
 */
export const CuteCharacterBreathe: React.FC<CuteCharacterBreatheProps> = ({
  children,
  breathDuration = 2.4,
  swayDuration = 3.3,
  delay = 0,
  scaleYDelta = 0.024,
  scaleXDelta = 0.020,
  skewDelta = 0.8,
  yDelta = -2,
  className = '',
  style,
}) => {
  const breatheVars = {
    '--breath-dur': `${breathDuration}s`,
    '--breath-del': `${delay}s`,
    '--breath-sx': `${1 - scaleXDelta}`,
    '--breath-sy': `${1 + scaleYDelta}`,
    '--breath-y': `${yDelta}px`,
    ...style,
  } as React.CSSProperties;

  const swayVars = {
    '--sway-dur': `${swayDuration}s`,
    '--sway-del': `${delay + 0.3}s`,
    '--sway-skew': `${skewDelta}deg`,
    '--sway-rot': `${skewDelta * 0.32}deg`,
  } as React.CSSProperties;

  return (
    <div className={`${styles.breatheLayer} ${className}`} style={breatheVars}>
      {skewDelta !== 0 ? (
        <div className={styles.swayLayer} style={swayVars}>
          {children}
        </div>
      ) : (
        children
      )}
    </div>
  );
};
