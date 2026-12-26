export interface RhythmPatternItem {
  time: number;
  instrument: 'clap' | 'kick';
}

export interface TunerRhythmViewProps {
  level: number;
  pattern: RhythmPatternItem[];
  bpm?: number;
  onSuccess: (score: number) => void;
  onFail?: (score?: number) => void;
  onExit?: () => void;
  hideExitButton?: boolean;
}

export type RhythmPhase = 'guide' | 'playing' | 'results';

export interface FloatingFeedbackText {
  id: number;
  text: string;
  color: string;
  side: 'left' | 'right';
}

export interface UserTapRecord {
  time: number;
  instrument: 'clap' | 'kick';
  pulseIndex?: number;
  deviationMs?: number;
  realDeviationMs?: number; // sin el ajuste del teléfono: es la que decide si se aprueba
}

export interface RhythmBallController {
  attach: (el: HTMLDivElement | null) => void;
  hoverCenter: (fromX?: number, fromY?: number) => void;
  countInPulse: () => void;
  jumpTo: (target: 'kick' | 'clap', fromX: number, fromY: number) => void;
  celebrate: (fromX: number, fromY: number) => void;
  rest: (fromX: number, fromY: number) => void;
}
