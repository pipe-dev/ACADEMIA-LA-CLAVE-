import { VoiceClassification } from './vocalRangeTypes';

// Convert Hz to Musical Note name + Octave (e.g. 261.6 Hz -> C4 / Do4)
export function hzToNoteName(freq: number): { noteName: string; octave: number; fullName: string } {
  if (!freq || isNaN(freq) || !isFinite(freq) || freq < 30) return { noteName: 'Do', octave: 1, fullName: 'Do1' };
  
  const noteNamesEs = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
  const midi = Math.round(12 * Math.log2(freq / 440) + 69);
  const noteIdx = (midi % 12 + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const noteName = noteNamesEs[noteIdx];
  
  return {
    noteName,
    octave,
    fullName: `${noteName}${octave}`
  };
}

const hzToMidi = (freq: number): number => Math.round(12 * Math.log2(freq / 440) + 69);

/**
 * Clasifica la voz comparando el centro del rango con las tres voces del género elegido.
 * Se decide por NOTAS, no por Hz: la misma nota cantada unos Hz arriba o abajo da siempre la misma voz.
 * Centros de referencia (MIDI): Bajo 52, Barítono 56, Tenor 60 · Contralto 65, Mezzosoprano 69, Soprano 72.
 * El corte está a mitad de camino entre voces vecinas; en empate gana la más aguda.
 */
export function classifyVoice(minHz: number, maxHz: number, gender: 'male' | 'female' = 'male'): VoiceClassification {
  const safeMin = Math.min(minHz || 110, maxHz || 440);
  const safeMax = Math.max(minHz || 110, maxHz || 440);
  const minMidi = hzToMidi(safeMin);
  const maxMidi = hzToMidi(safeMax);
  const center = (minMidi + maxMidi) / 2;

  if (gender === 'female') {
    // Alcanzar La#5 o más sin bajar de Sol3 es propio de soprano aunque el centro quede algo por debajo
    if (center >= 70.5 || (maxMidi >= 82 && minMidi >= 55)) {
      return {
        classification: 'Soprano',
        description: 'Voz femenina brillante y aguda, con gran capacidad en el registro superior.',
        tips: [
          'Utiliza el apoyo abdominal constante para proyectar sobreagudos.',
          'Practica vocalizaciones ligadas sin tensionar el cuello.'
        ]
      };
    } else if (center < 67) {
      return {
        classification: 'Contralto',
        description: 'Voz femenina grave y profunda, de timbre oscuro, cálido y resonante.',
        tips: [
          'Aprovecha la sonoridad de tu registro de pecho.',
          'Mantén el diafragma relajado para dar cuerpo a las notas graves.'
        ]
      };
    } else {
      return {
        classification: 'Mezzosoprano',
        description: 'Voz femenina intermedia muy versátil, con graves cálidos y agudos expresivos.',
        tips: [
          'Desarrolla la voz mixta para transiciones suaves.',
          'Cuida la resonancia de pecho en pasajes medios.'
        ]
      };
    }
  } else {
    if (center < 54) {
      return {
        classification: 'Bajo',
        description: 'Voz masculina muy grave con graves profundos y resonantes en registro inferior.',
        tips: [
          'Mantén el diafragma relajado y profundo.',
          'Cuida la hidratación constante para proteger los pliegues vocales.'
        ]
      };
    } else if (center >= 58) {
      return {
        classification: 'Tenor',
        description: 'Voz masculina aguda. Gran flexibilidad en tonos medios-altos y registro agudo.',
        tips: [
          'Mantén la mandíbula relajada en la zona de paso (Fa4 - Sol4).',
          'Usa el apoyo de aire para mantener agudos limpios.'
        ]
      };
    } else {
      return {
        classification: 'Barítono',
        description: 'La voz masculina más versátil. Equilibrio perfecto entre graves cálidos y medios potentes.',
        tips: [
          'Desarrolla la resonancia en la máscara para facilitar tonos medios sin fatiga.',
          'Evita empujar aire excesivo al buscar notas agudas.'
        ]
      };
    }
  }
}
