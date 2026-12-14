'use client';
import React, { useEffect, useState } from 'react';
import { motion, useAnimationControls } from 'motion/react';
import { Drum, Play, RotateCcw, Zap } from 'lucide-react';
import { RhythmPhase, FloatingFeedbackText } from './rhythmTypes';

interface RhythmStageArenaProps {
  phase: RhythmPhase;
  countInNumber: number | null;
  score: number;
  ballControls: ReturnType<typeof useAnimationControls>;
  floatingTexts: FloatingFeedbackText[];
  combo: number;
  variant?: 'dark' | 'theme';
  onReplayGuide?: () => void;
}

interface PlayingStatusBadgeProps {
  isThemeVariant: boolean;
  onReplayGuide?: () => void;
}

const PlayingStatusBadge: React.FC<PlayingStatusBadgeProps> = ({
  isThemeVariant,
  onReplayGuide,
}) => {
  const [showReplayHint, setShowReplayHint] = useState(false);

  useEffect(() => {
    if (!onReplayGuide) return;
    const interval = setInterval(() => {
      setShowReplayHint((prev) => !prev);
    }, 3000);
    return () => clearInterval(interval);
  }, [onReplayGuide]);

  const badgeColors = isThemeVariant
    ? 'bg-white/90 dark:bg-slate-900/90 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 shadow-xs'
    : 'bg-slate-900/90 border border-emerald-600/80 text-emerald-300 shadow-md';

  const iconColor = isThemeVariant
    ? 'text-emerald-500 dark:text-emerald-400'
    : 'text-emerald-400';

  const content = (
    <>
      {onReplayGuide && showReplayHint ? (
        <RotateCcw className={`w-4 h-4 shrink-0 ${iconColor}`} />
      ) : (
        <Play className={`w-4 h-4 shrink-0 ${iconColor}`} />
      )}
      <span>
        {onReplayGuide && showReplayHint
          ? 'o escucha el ritmo de nuevo'
          : '¡Ahora tú! Sigue el ritmo'}
      </span>
    </>
  );

  if (onReplayGuide) {
    return (
      <button
        type="button"
        onClick={onReplayGuide}
        title="Tocar para escuchar la guía de nuevo"
        className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full font-heading font-extrabold text-xs backdrop-blur-xs animate-pulse cursor-pointer hover:scale-[1.02] active:scale-95 transition-transform ${badgeColors}`}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full font-heading font-extrabold text-xs backdrop-blur-xs animate-pulse ${badgeColors}`}
    >
      {content}
    </div>
  );
};

export const RhythmStageArena: React.FC<RhythmStageArenaProps> = ({
  phase,
  countInNumber,
  score,
  ballControls,
  floatingTexts,
  combo,
  variant = 'dark',
  onReplayGuide,
}) => {
  const isThemeVariant = variant === 'theme';

  return (
    <div
      className={`relative w-full h-full flex-1 min-h-[310px] rounded-3xl flex flex-col items-center justify-between pt-3 sm:pt-4 px-4 pb-2 overflow-hidden ${
        isThemeVariant
          ? 'bg-[#e9f0ff] dark:bg-[#0b1828] border border-blue-100 dark:border-slate-800 shadow-inner'
          : 'bg-gradient-to-b from-[#0f1f38] via-[#0b172a] to-[#070f1c] border border-blue-900/40 shadow-2xl'
      }`}
    >
      {/* Technical Grid Background */}
      <div
        className={`absolute inset-0 bg-[size:24px_24px] pointer-events-none ${
          isThemeVariant
            ? 'bg-[linear-gradient(to_right,#1b2b3f15_1px,transparent_1px),linear-gradient(to_bottom,#1b2b3f15_1px,transparent_1px)] dark:bg-[linear-gradient(to_right,#1b2b3f_1px,transparent_1px),linear-gradient(to_bottom,#1b2b3f_1px,transparent_1px)] opacity-60'
            : 'bg-[linear-gradient(to_right,#1e3a5f25_1px,transparent_1px),linear-gradient(to_bottom,#1e3a5f25_1px,transparent_1px)]'
        }`}
      />
      {!isThemeVariant && (
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(59,130,246,0.12)_0%,transparent_75%)] pointer-events-none" />
      )}

      {/* Phase Status Banner at the Top */}
      <div className="relative z-10 w-full flex items-center justify-center pt-1">
        {phase === 'guide' && (
          <div
            className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full font-heading font-extrabold text-xs backdrop-blur-xs ${
              isThemeVariant
                ? 'bg-white/90 dark:bg-slate-900/90 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 shadow-xs'
                : 'bg-slate-900/90 border border-indigo-700/80 text-indigo-300 shadow-md'
            }`}
          >
            <Drum
              className={`w-4 h-4 animate-bounce ${
                isThemeVariant ? 'text-indigo-500 dark:text-indigo-400' : 'text-indigo-400'
              }`}
            />
            <span>
              {countInNumber !== null
                ? `Conteo: ${countInNumber} de 4`
                : 'Escucha la guía con atención...'}
            </span>
          </div>
        )}
        {phase === 'playing' && (
          <PlayingStatusBadge
            isThemeVariant={isThemeVariant}
            onReplayGuide={onReplayGuide}
          />
        )}
        {phase === 'results' && (
          <div
            className={`space-y-1 text-center px-6 py-2 rounded-2xl border backdrop-blur-xs ${
              isThemeVariant
                ? 'bg-white/95 dark:bg-slate-900/95 border-slate-200 dark:border-slate-700 shadow-sm'
                : 'bg-slate-900/95 border-slate-700 shadow-md'
            }`}
          >
            <div
              className={`text-lg font-heading font-black ${
                isThemeVariant ? 'text-slate-900 dark:text-white' : 'text-white'
              }`}
            >
              Precisión: {score}%
            </div>
            <p
              className={`text-xs font-semibold ${
                isThemeVariant ? 'text-slate-500 dark:text-slate-400' : 'text-slate-400'
              }`}
            >
              {score >= 80
                ? '¡Excelente compás! Nivel Aprobado'
                : 'Necesitas al menos 80% para aprobar'}
            </p>
          </div>
        )}
      </div>

      {/* Main Jump Arena: Stage with Baseline Plunging to Buttons */}
      <div className="relative w-full flex-1 min-h-[220px] flex items-end justify-center pb-3 overflow-visible">
        {/* 3D Ball with Spherical Shaders: Hardware GPU accelerated */}
        <motion.div
          initial={{ x: 0, y: -90, scaleX: 1, scaleY: 1, rotate: 0 }}
          animate={ballControls}
          style={{
            transformOrigin: '50% 100%',
            willChange: 'transform',
            background:
              'radial-gradient(circle at 45% 40%, #e0e7ff 0%, #a5b4fc 20%, #6366f1 45%, #4338ca 70%, #1e1b4b 90%, #0c0a2a 100%)',
            boxShadow:
              'inset -8px -10px 22px rgba(10, 8, 38, 0.95), inset 5px 6px 14px rgba(255, 255, 255, 0.45), inset 0 -3px 8px rgba(165, 180, 252, 0.35), 0 16px 30px -4px rgba(15, 23, 42, 0.45)',
          }}
          className="w-20 h-20 sm:w-22 sm:h-22 rounded-full relative z-20 cursor-default overflow-hidden border border-white/20 transform-gpu"
        >
          {/* 3D Specular Highlight Bulb (Glass sheen) */}
          <div className="absolute top-2.5 left-4 w-6 h-3.5 rounded-full bg-gradient-to-b from-white/80 via-white/35 to-transparent blur-[0.6px] pointer-events-none transform -rotate-12" />
          <div className="absolute top-3 left-5.5 w-2 h-1.5 rounded-full bg-white/95 blur-[0.3px] pointer-events-none" />

          {/* Central 3D Volume Light Bloom */}
          <div className="absolute inset-2.5 rounded-full bg-gradient-to-tr from-transparent via-indigo-100/20 to-white/25 blur-[1.5px] pointer-events-none" />

          {/* Floor Ambient Bounce Light on bottom edge */}
          <div className="absolute bottom-1 left-3.5 right-3.5 h-2 rounded-full bg-indigo-200/25 blur-[1px] pointer-events-none" />
        </motion.div>
      </div>

      {/* Floating Feedback & Combo Counter */}
      {floatingTexts.map((f) => (
        <motion.div
          key={f.id}
          initial={{ opacity: 1, y: 0, scale: 0.8 }}
          animate={{ opacity: 0, y: -45, scale: 1.15 }}
          transition={{ duration: 0.8 }}
          className={`absolute top-14 ${
            f.side === 'left' ? 'left-8 sm:left-14' : 'right-8 sm:right-14'
          } font-heading font-black text-xl drop-shadow-md z-30 ${f.color}`}
        >
          {f.text}
        </motion.div>
      ))}

      {combo >= 2 && (
        <div
          className={`relative z-10 text-sm font-heading font-black flex items-center gap-1 animate-bounce pb-0.5 ${
            isThemeVariant ? 'text-amber-500 dark:text-amber-400' : 'text-amber-400'
          }`}
        >
          <Zap className="w-4 h-4 fill-current" />
          <span>Combo x{combo}</span>
        </div>
      )}
    </div>
  );
};
