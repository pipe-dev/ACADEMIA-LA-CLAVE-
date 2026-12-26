import React from 'react';

/** Piezas de Papá Noel y sus renos con volumen: solo degradados, sin filtros, para que el teléfono las dibuje una vez y luego solo las mueva. */

const fill = (name: string) => `url(#noel-${name})`;

/** Esferas iluminadas desde arriba a la izquierda, con luz rebotada en el borde: [brillo, medio, sombra, rebote]. */
const BALLS: Record<string, readonly [string, string, string, string]> = {
  skin: ['#ffeadb', '#fbc4a2', '#d9835f', '#eda27f'],
  nose: ['#ffd3c2', '#f08a70', '#b8473a', '#dd7460'],
  red: ['#ff7a72', '#d81f33', '#7a0719', '#a81a2e'],
  fur: ['#ffffff', '#f3f6fb', '#b4c0d6', '#d3dcec'],
  green: ['#7be3a4', '#23854f', '#083a21', '#1c6b41'],
  sack: ['#dba46c', '#94592c', '#43230d', '#75431f'],
  deer: ['#e6b27d', '#ad6d3d', '#5a2e15', '#8a5430'],
  deerFar: ['#a86f42', '#7a4726', '#3c1d0c', '#5c3218'],
  cream: ['#fff6e6', '#f0d2a8', '#b98553', '#d9ae7c'],
  hoof: ['#8a6a58', '#432a1e', '#160b06', '#33201a'],
  rednose: ['#ffd0c8', '#ff2f3f', '#a30016', '#e0273a'],
  gold: ['#fffbd6', '#f8c548', '#8f5209', '#d9992e'],
  violet: ['#b7b8ff', '#5557e0', '#22237a', '#4244bd'],
  iris: ['#9bdcff', '#2f86d6', '#0d3a78', '#3f9be6'],
  brown: ['#c98a55', '#6b3a1b', '#2a1206', '#8a5028'],
};

export const Noel3dDefs: React.FC = () => (
  <defs>
    {Object.entries(BALLS).map(([name, [light, mid, dark, bounce]]) => (
      <radialGradient key={name} id={`noel-${name}`} cx="0.42" cy="0.38" r="0.72" fx="0.32" fy="0.2">
        <stop offset="0" stopColor={light} />
        <stop offset="0.42" stopColor={mid} />
        <stop offset="0.88" stopColor={dark} />
        <stop offset="1" stopColor={bounce} />
      </radialGradient>
    ))}
    <linearGradient id="noel-lacquer" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="#ff6a66" />
      <stop offset="0.3" stopColor="#d61a30" />
      <stop offset="0.78" stopColor="#7c0619" />
      <stop offset="1" stopColor="#a5152b" />
    </linearGradient>
    <linearGradient id="noel-metal" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="#fff6c4" />
      <stop offset="0.4" stopColor="#f4b93a" />
      <stop offset="0.75" stopColor="#99590d" />
      <stop offset="1" stopColor="#e0a63c" />
    </linearGradient>
    <linearGradient id="noel-antler" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stopColor="#f3d8ae" />
      <stop offset="0.5" stopColor="#b98a57" />
      <stop offset="1" stopColor="#6b4423" />
    </linearGradient>
    <radialGradient id="noel-blush">
      <stop offset="0" stopColor="#ff6b5e" stopOpacity="0.65" />
      <stop offset="1" stopColor="#ff6b5e" stopOpacity="0" />
    </radialGradient>
    <radialGradient id="noel-shade">
      <stop offset="0" stopColor="#2a0610" stopOpacity="0.55" />
      <stop offset="1" stopColor="#2a0610" stopOpacity="0" />
    </radialGradient>
    <radialGradient id="noel-glow">
      <stop offset="0" stopColor="#ff5a5a" stopOpacity="0.75" />
      <stop offset="1" stopColor="#ff3347" stopOpacity="0" />
    </radialGradient>
    <radialGradient id="noel-shine">
      <stop offset="0" stopColor="#fff" stopOpacity="0.9" />
      <stop offset="1" stopColor="#fff" stopOpacity="0" />
    </radialGradient>
  </defs>
);

/** Redondeo fijo: el servidor y el teléfono deben escribir el mismo número. */
const n = (value: number) => Math.round(value * 100) / 100;

/** Pompón de pelo: mechones alrededor de una bola. */
const FurBall: React.FC<{ cx: number; cy: number; r: number }> = ({ cx, cy, r }) => (
  <>
    {Array.from({ length: 13 }, (_, i) => {
      const a = (i / 13) * Math.PI * 2;
      return <circle key={i} cx={n(cx + Math.cos(a) * r * 0.72)} cy={n(cy + Math.sin(a) * r * 0.72)} r={n(r * (0.34 + (i % 3) * 0.05))} fill={fill('fur')} />;
    })}
    <circle cx={cx} cy={cy} r={n(r * 0.8)} fill={fill('fur')} />
  </>
);

/** Ribete de pelo a lo largo de una curva suave entre dos puntos. */
const FurTrim: React.FC<{ x1: number; y1: number; x2: number; y2: number; bend: number; r: number }> = ({ x1, y1, x2, y2, bend, r }) => {
  const length = Math.hypot(x2 - x1, y2 - y1);
  const count = Math.max(4, Math.round(length / (r * 0.75)));
  const at = (t: number) => ({
    x: x1 + (x2 - x1) * t,
    y: y1 + (y2 - y1) * t - 4 * bend * t * (1 - t),
  });
  return (
    <>
      {[0.45, -0.35, 0.05].map((shift, row) =>
        Array.from({ length: count + 1 }, (_, i) => {
          const p = at(i / count);
          const wobble = ((i * 7 + row * 5) % 4) * 0.06;
          return <circle key={`${row}-${i}`} cx={n(p.x)} cy={n(p.y + shift * r)} r={n(r * (0.72 + wobble))} fill={fill('fur')} />;
        })
      )}
    </>
  );
};

/** Cabeza de Papá Noel en una caja de 100 x 118. El pompón cae hacia atrás (izquierda). */
export const SantaHead: React.FC = () => (
  <g>
    {/* Gorro */}
    <path d="M56 4 C36 -10 8 -2 3 26 C1 36 13 38 16 29 C21 18 34 18 48 24 Z" fill={fill('red')} />
    <path d="M22 42 C21 14 40 -2 60 4 C75 9 80 26 78 42 Z" fill={fill('red')} />
    <path d="M52 8 C42 12 34 20 32 30 M66 10 C64 18 58 24 50 28 M30 6 C24 10 20 14 18 20" fill="none" stroke="#6b0517" strokeWidth="2.2" strokeLinecap="round" opacity="0.4" />
    <ellipse cx="44" cy="14" rx="9" ry="4.5" fill={fill('shine')} opacity="0.5" transform="rotate(-28 44 14)" />
    <FurBall cx={8} cy={36} r={9.5} />
    {/* Cara */}
    <ellipse cx="50" cy="58" rx="27" ry="24" fill={fill('skin')} />
    <ellipse cx="50" cy="44" rx="26" ry="7" fill={fill('shade')} opacity="0.55" />
    <circle cx="32" cy="64" r="9" fill={fill('blush')} />
    <circle cx="68" cy="64" r="9" fill={fill('blush')} />
    {/* Barba */}
    <path d="M21 54 C10 70 14 88 22 96 C24 106 36 112 42 111 C46 118 56 118 60 111 C68 112 78 104 79 95 C88 86 90 70 79 54 C76 68 66 71 50 70 C34 71 24 68 21 54 Z" fill={fill('fur')} />
    <path
      d="M25 70 C22 82 27 92 33 98 M33 76 C31 88 36 98 42 104 M42 82 C41 92 45 102 50 108 M75 70 C79 82 73 92 67 98 M67 76 C69 88 64 98 59 104 M58 82 C59 90 56 98 53 102"
      fill="none"
      stroke="#8d9cba"
      strokeWidth="1.5"
      strokeLinecap="round"
      opacity="0.55"
    />
    <path d="M28 76 C27 84 30 90 34 94 M70 74 C73 82 70 90 66 94 M46 86 C46 94 48 100 51 104" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
    {/* Sonrisa */}
    <path d="M37 72 C42 90 58 90 63 72 C56 76 44 76 37 72 Z" fill="#5e0d16" />
    <path d="M43 81 C47 87 53 87 57 81 C53 78 47 78 43 81 Z" fill="#f0697a" />
    <path d="M39.5 74 C46 77.5 54 77.5 60.5 74 L59.5 77 C54 79.5 46 79.5 40.5 77 Z" fill="#fff" />
    {/* Bigote */}
    <path d="M50 67 C42 60 28 62 20 74 C28 81 43 80 50 71 Z" fill={fill('fur')} />
    <path d="M50 67 C58 60 72 62 80 74 C72 81 57 80 50 71 Z" fill={fill('fur')} />
    <path d="M46 69 C38 67 31 69 26 74 M45 72 C39 72 34 74 31 77 M54 69 C62 67 69 69 74 74 M55 72 C61 72 66 74 69 77" fill="none" stroke="#8d9cba" strokeWidth="1.1" strokeLinecap="round" opacity="0.6" />
    {/* Ojos */}
    <g className="santa-blink">
      {[39.5, 60.5].map((x) => (
        <g key={x}>
          <ellipse cx={x} cy="53" rx="6" ry="7" fill="#fff" stroke="#c07a5c" strokeWidth="0.6" />
          <circle cx={x + 0.9} cy="53.8" r="4.4" fill={fill('iris')} />
          <circle cx={x + 1.1} cy="53.8" r="2.4" fill="#0a0f1c" />
          <circle cx={x - 0.8} cy="51.4" r="1.7" fill="#fff" />
          <circle cx={x + 2.7} cy="56" r="0.8" fill="#fff" opacity="0.8" />
          <path d={`M${x - 6.4} 51.5 C${x - 4} 44.6 ${x + 4} 44.6 ${x + 6.4} 51.5 C${x + 3} 48.4 ${x - 3} 48.4 ${x - 6.4} 51.5 Z`} fill="#eba583" />
        </g>
      ))}
    </g>
    <path d="M30 45 C34 39 43 39 47 44 C42 43.5 36 44 31 48 Z" fill={fill('fur')} />
    <path d="M70 45 C66 39 57 39 53 44 C58 43.5 64 44 69 48 Z" fill={fill('fur')} />
    {/* Nariz */}
    <ellipse cx="50" cy="63.5" rx="7.6" ry="6.6" fill={fill('nose')} />
    <ellipse cx="47.4" cy="60.6" rx="2.6" ry="1.7" fill="#fff" opacity="0.75" />
    <FurTrim x1={22} y1={39} x2={78} y2={39} bend={4} r={6.2} />
  </g>
);

/** Papá Noel colgado de la cabecera: cabeza, hombros y guantes en una caja de 100 x 118. */
export const HangingSanta: React.FC = () => (
  <>
    <Noel3dDefs />
    <path d="M4 118 C4 84 26 70 50 70 C74 70 96 84 96 118 Z" fill={fill('red')} />
    <g transform="translate(13 0) scale(0.74)">
      <SantaHead />
    </g>
    <FurTrim x1={8} y1={101} x2={22} y2={101} bend={0} r={4.4} />
    <FurTrim x1={78} y1={101} x2={92} y2={101} bend={0} r={4.4} />
    <ellipse cx="14" cy="109" rx="9" ry="8" fill={fill('green')} />
    <ellipse cx="86" cy="109" rx="9" ry="8" fill={fill('green')} />
    <circle cx="21" cy="105" r="3.6" fill={fill('green')} />
    <circle cx="79" cy="105" r="3.6" fill={fill('green')} />
  </>
);

/** Trineo con regalos y Papá Noel sentado, sin el brazo que saluda. Caja de 190 x 190. */
export const SleighBody: React.FC = () => (
  <>
    <Noel3dDefs />
    {/* Regalos y saco */}
    <g transform="rotate(-12 26 62)">
      <rect x="10" y="46" width="30" height="30" rx="4" fill={fill('green')} />
      <path d="M25 46 v30 M10 60 h30" stroke={fill('gold')} strokeWidth="5" />
      <path d="M25 46 C14 32 8 42 25 46 C42 42 36 32 25 46" fill={fill('gold')} stroke="#a8680f" strokeWidth="0.8" />
    </g>
    <path d="M14 122 C-2 84 22 66 40 70 C62 68 72 96 66 122 Z" fill={fill('sack')} />
    <path d="M24 84 C20 96 20 106 24 116 M44 78 C48 92 48 104 44 116" fill="none" stroke="#371a08" strokeWidth="2.4" strokeLinecap="round" opacity="0.45" />
    <g transform="rotate(10 50 62)">
      <rect x="40" y="52" width="22" height="22" rx="3.5" fill={fill('violet')} />
      <path d="M51 52 v22" stroke="#fff" strokeWidth="4" opacity="0.9" />
    </g>
    {/* Cuerpo */}
    <path d="M56 138 C48 98 70 84 94 84 C122 84 138 104 134 138 Z" fill={fill('red')} />
    <ellipse cx="96" cy="94" rx="30" ry="9" fill={fill('shade')} opacity="0.8" />
    <FurTrim x1={98} y1={92} x2={101} y2={134} bend={0} r={5} />
    <path d="M57 124 C80 131 112 131 134 122 L134 132 C112 140 80 140 57 133 Z" fill="#1c1a22" />
    <path d="M60 127 C80 133 112 133 131 125" fill="none" stroke="#77748a" strokeWidth="1.4" opacity="0.8" />
    <rect x="90" y="122" width="17" height="15" rx="3" fill={fill('gold')} />
    <rect x="94" y="126" width="9" height="7" rx="1.5" fill="#1c1a22" />
    <g transform="translate(47 -4) scale(0.92)">
      <SantaHead />
    </g>
    {/* Brazo apoyado en el borde */}
    <path d="M70 92 C54 94 44 106 44 118 L60 122 C62 114 70 108 78 106 Z" fill={fill('red')} />
    <FurTrim x1={43} y1={115} x2={61} y2={118} bend={0} r={4.8} />
    {/* Trineo */}
    <path d="M6 100 C0 84 18 78 26 92 C32 112 54 118 84 118 L126 118 C146 118 152 108 154 96 C156 84 174 84 174 98 C174 110 170 118 164 128 C152 150 140 156 112 156 L52 156 C24 156 12 134 6 100 Z" fill={fill('lacquer')} />
    <path d="M12 96 C18 118 40 125 84 125 L126 125 C150 125 158 114 162 98" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" opacity="0.45" />
    <path d="M14 112 C24 142 40 148 56 148 L110 148 C136 148 146 142 158 122" fill="none" stroke={fill('gold')} strokeWidth="3.4" strokeLinecap="round" />
    <path d="M58 137 C66 128 78 128 82 137 C86 146 98 146 102 137 C106 130 118 130 122 138" fill="none" stroke={fill('gold')} strokeWidth="3" strokeLinecap="round" />
    <circle cx="58" cy="137" r="3.6" fill={fill('gold')} />
    <circle cx="122" cy="138" r="3.6" fill={fill('gold')} />
    <circle cx="12" cy="92" r="6.4" fill={fill('gold')} />
    <circle cx="166" cy="93" r="6.4" fill={fill('gold')} />
    <ellipse cx="51" cy="122" rx="10" ry="8" fill={fill('green')} />
    {/* Patines */}
    <path d="M52 154 C50 162 48 166 44 172 M118 154 C120 162 122 166 126 172" stroke="#a8680f" strokeWidth="6" fill="none" strokeLinecap="round" />
    <path d="M16 173 H150 C172 173 182 162 178 150 C175 142 165 145 168 152" fill="none" stroke="#7a4508" strokeWidth="7.5" strokeLinecap="round" />
    <path d="M16 171.6 H150 C170 171.6 180 161 176.6 150 C174 144 167 146 168.6 151" fill="none" stroke="#f9d065" strokeWidth="4" strokeLinecap="round" />
    <path d="M22 170 H146" stroke="#fffbe0" strokeWidth="1.3" strokeLinecap="round" opacity="0.9" />
  </>
);

/** Brazo que saluda, con el hombro en la esquina inferior izquierda. Caja de 60 x 70. */
export const WavingArm: React.FC = () => (
  <>
    <path d="M4 60 C2 46 18 34 28 22 L42 32 C38 48 26 66 14 68 C8 69 5 66 4 60 Z" fill={fill('red')} />
    <path d="M12 60 C20 52 28 44 33 34" fill="none" stroke="#ffb0a8" strokeWidth="2" strokeLinecap="round" opacity="0.5" />
    <ellipse cx="42" cy="13" rx="9.5" ry="10.5" fill={fill('green')} />
    <ellipse cx="31.5" cy="15" rx="3.8" ry="6" fill={fill('green')} transform="rotate(-38 31.5 15)" />
    <FurTrim x1={27} y1={21} x2={43} y2={30} bend={0} r={5.2} />
  </>
);

/** Pata con la cadera arriba. Caja de 30 x 60. */
export const DeerLeg: React.FC<{ far?: boolean; hind?: boolean }> = ({ far = false, hind = false }) => {
  const coat = fill(far ? 'deerFar' : 'deer');
  return (
    <>
      <path
        d={
          hind
            ? 'M6 4 C2 16 8 26 12 30 C9 38 9 44 11 50 L18 50 C18 43 19 36 20 30 C26 20 26 10 22 3 Z'
            : 'M8 2 C6 16 9 26 11 31 C11 38 11 44 12 50 L18 50 C19 43 19 37 19 31 C22 22 23 12 21 2 Z'
        }
        fill={coat}
      />
      <path d="M10.5 48 L19.5 48 C21 53 22 56 22 58 L10 58 C9.6 55 10 51 10.5 48 Z" fill={fill('hoof')} />
    </>
  );
};

/** Cuerpo del reno mirando a la derecha, sin patas. Caja de 130 x 130. */
export const DeerBody: React.FC<{ redNose: boolean }> = ({ redNose }) => (
  <>
    <Noel3dDefs />
    <path d="M22 66 C10 58 6 66 10 78 C16 80 22 76 24 72 Z" fill={fill('cream')} />
    {/* Cuerna y oreja lejanas */}
    <path d="M100 26 C104 16 112 12 112 2 M106 15 C112 14 116 12 119 7" fill="none" stroke="#7d5632" strokeWidth="4" strokeLinecap="round" />
    {/* Tronco y cuello */}
    <path d="M18 78 C14 60 34 54 54 58 C68 60 74 52 80 40 L102 46 C104 66 98 88 80 96 C60 104 24 102 18 78 Z" fill={fill('deer')} />
    <path d="M78 58 C86 66 98 64 101 54 C103 72 98 86 84 93 C80 84 76 70 78 58 Z" fill={fill('cream')} />
    <path d="M30 94 C46 101 66 100 78 95 C66 92 46 90 30 94 Z" fill={fill('cream')} opacity="0.75" />
    <ellipse cx="42" cy="63" rx="17" ry="4.6" fill={fill('shine')} opacity="0.55" transform="rotate(-3 42 63)" />
    {[[32, 72, 2.6], [41, 69, 2.1], [38, 78, 1.8], [50, 70, 1.7]].map(([x, y, r]) => (
      <circle key={x} cx={x} cy={y} r={r} fill="#fff1d8" opacity="0.8" />
    ))}
    {/* Arnés */}
    <path d="M56 57 C62 70 62 86 56 100" fill="none" stroke="#7a0719" strokeWidth="8" />
    <path d="M55 57 C61 70 61 86 55 100" fill="none" stroke="#e2293c" strokeWidth="5" />
    <path d="M76 60 C84 74 96 74 103 60" fill="none" stroke="#7a0719" strokeWidth="8.5" strokeLinecap="round" />
    <path d="M76 58.6 C84 72 96 72 103 58.6" fill="none" stroke="#e2293c" strokeWidth="5.4" strokeLinecap="round" />
    {[[80, 67], [90, 72], [100, 67]].map(([x, y]) => (
      <circle key={x} cx={x} cy={y} r="4" fill={fill('gold')} />
    ))}
    <circle cx="59.5" cy="76" r="4" fill={fill('gold')} />
    {/* Oreja */}
    <path d="M84 30 C70 20 64 24 62 30 C68 38 78 40 86 38 Z" fill={fill('deer')} />
    <path d="M82 31 C74 26 69 27 67 30 C72 34 78 36 83 35 Z" fill="#f2b9a0" />
    {/* Cabeza y hocico */}
    <ellipse cx="96" cy="36" rx="18" ry="16.5" fill={fill('deer')} />
    <ellipse cx="111" cy="44" rx="13" ry="10" fill={fill('cream')} />
    <path d="M103 50 C108 55 115 54 119 49" fill="none" stroke="#7d4a2a" strokeWidth="1.7" strokeLinecap="round" />
    <circle cx="103" cy="47" r="5.5" fill={fill('blush')} opacity="0.7" />
    {/* Ojo */}
    <ellipse cx="102" cy="32" rx="5.8" ry="7.2" fill="#fff" />
    <circle cx="103.4" cy="33" r="4.6" fill={fill('brown')} />
    <circle cx="103.6" cy="33" r="2.8" fill="#0d0503" />
    <circle cx="101.8" cy="30.4" r="1.8" fill="#fff" />
    <circle cx="105.4" cy="35.4" r="0.8" fill="#fff" opacity="0.8" />
    <path d="M95.6 30 C97 23.6 106 23 108 29 C104 26.4 99 27 95.6 30 Z" fill="#8a5430" />
    <path d="M97 22 C100 19.6 105 19.6 108 22" fill="none" stroke="#5a2e15" strokeWidth="2" strokeLinecap="round" />
    {/* Cuerna cercana */}
    <path d="M88 24 C84 14 74 12 74 1 M80 14 C74 15 69 13 66 8 M88 24 C86 14 90 8 90 1" fill="none" stroke="#5f3c1d" strokeWidth="6" strokeLinecap="round" />
    <path d="M88 24 C84 14 74 12 74 1 M80 14 C74 15 69 13 66 8 M88 24 C86 14 90 8 90 1" fill="none" stroke={fill('antler')} strokeWidth="4.2" strokeLinecap="round" />
    {/* Nariz */}
    {redNose && <circle cx="122" cy="40" r="14" fill={fill('glow')} />}
    <ellipse cx="121.5" cy="40" rx={redNose ? 6.6 : 4.8} ry={redNose ? 6 : 4.2} fill={fill(redNose ? 'rednose' : 'hoof')} />
    <ellipse cx="119.6" cy="37.6" rx="1.9" ry="1.3" fill="#fff" opacity="0.9" />
  </>
);
