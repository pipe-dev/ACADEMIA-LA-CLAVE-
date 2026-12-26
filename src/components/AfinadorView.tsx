'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { audioService } from '../utils/audioService';
import { markVocalRangeCheckCompleted } from '../utils/vocalRangeHelper';
import {
  voicePlayback,
  generateUserNotePool,
  getComfortableChromaticNotes,
  getBlackKeyPositions,
  ChromaticNoteButtonInfo
} from '../utils/voicePlaybackService';
import {
  Difficulty,
  ChallengeDifficulty,
  difficultyLevels,
  getRhythmChallengeConfig
} from '../data/tunerLevelsData';
import { PitchStabilityChart } from './PitchStabilityChart';
import { TunerRhythmView } from './TunerRhythmView';
import { getTimeToNextLife } from '../utils/livesEngine';
import { AfinadorViewProps, TunerSubView } from './afinador/afinadorTypes';
import { useAfinadorPitch } from './afinador/useAfinadorPitch';
import { useAfinadorLevels } from './afinador/useAfinadorLevels';
import { TunerSphereCard } from './afinador/TunerSphereCard';
import { ChromaticKeyboard } from './afinador/ChromaticKeyboard';
import { TunerToolsAccordion } from './afinador/TunerToolsAccordion';
import { TunerHistorySection } from './afinador/TunerHistorySection';
import { TunerSubViewsOrchestrator } from './afinador/TunerSubViewsOrchestrator';
import { TunerModals } from './afinador/TunerModals';
import { TunerLivesLockedGate } from './afinador/TunerLivesLockedGate';
import { isTourActive, isTourPendingOrActive } from '../utils/tour';

export const AfinadorView: React.FC<AfinadorViewProps> = ({
  userStats,
  darkMode = false,
  zenMode = false,
  onUpdateQuestProgress,
  onUpdateStats,
  onLoseLife,
  onOpenRecoveryExam,
  onOpenStore
}) => {
  // ─── 1. Vocal Range Calibration State ──────────────────────────────
  const [effectiveRangeData, setEffectiveRangeData] = useState(() => {
    if (userStats.vocalRangeData) return userStats.vocalRangeData;
    try {
      const saved = localStorage.getItem('laclave_vocal_range_saved');
      if (saved) return JSON.parse(saved);
    } catch {}
    return null;
  });

  const [gender, setGender] = useState<'masculino' | 'femenino'>(() => {
    try {
      const saved = localStorage.getItem('laclave_voice_gender');
      if (saved === 'masculino' || saved === 'femenino') return saved;
      const savedRange = localStorage.getItem('laclave_vocal_range_saved');
      if (savedRange) {
        const parsed = JSON.parse(savedRange);
        if (parsed.gender === 'masculino' || parsed.gender === 'femenino') return parsed.gender;
        if (
          parsed.classification === 'Bajo' ||
          parsed.classification === 'Barítono' ||
          parsed.classification === 'Tenor'
        ) {
          return 'masculino';
        }
      }
    } catch {}
    return 'femenino';
  });

  const [isRangeRequiredModalOpen, setIsRangeRequiredModalOpen] = useState<boolean>(false);

  // El modal de calibración de tesitura obligatoria debe salir SOLO DESPUÉS de ver el tutorial guiado de Afinador
  useEffect(() => {
    if (effectiveRangeData) {
      setIsRangeRequiredModalOpen(false);
      return;
    }

    if (!isTourPendingOrActive('afinador')) {
      const timer = setTimeout(() => {
        if (!effectiveRangeData && !isTourActive()) {
          setIsRangeRequiredModalOpen(true);
        }
      }, 400);
      return () => clearTimeout(timer);
    }

    const handleTourCompleted = (e: Event) => {
      const ce = e as CustomEvent<{ section: string }>;
      if (ce.detail?.section === 'afinador') {
        setTimeout(() => {
          if (!effectiveRangeData && !isTourActive()) {
            setIsRangeRequiredModalOpen(true);
          }
        }, 500);
      }
    };

    window.addEventListener('laclave_tour_section_completed', handleTourCompleted);
    return () => {
      window.removeEventListener('laclave_tour_section_completed', handleTourCompleted);
    };
  }, [effectiveRangeData]);

  useEffect(() => {
    voicePlayback.preloadNotes(gender);
  }, [gender]);

  useEffect(() => {
    if (userStats.vocalRangeData) {
      setEffectiveRangeData(userStats.vocalRangeData);
      // El rango puede llegar de la nube con la vista abierta: la voz de referencia debe ser la del mismo género
      if (userStats.vocalRangeData.gender) setGender(userStats.vocalRangeData.gender);
      setIsRangeRequiredModalOpen(false);
    }
  }, [userStats.vocalRangeData]);

  // ─── 2. Adaptive Note Pool & 12 Chromatic Notes ──────────────────
  const userNotePool = useMemo(() => {
    return generateUserNotePool(effectiveRangeData, gender);
  }, [effectiveRangeData, gender]);

  // ─── 3. Tuner Mode & Note Selection ──────────────────────────────
  const [tunerMode, setTunerMode] = useState<'libre' | 'niveles'>('libre');
  const [difficulty, setDifficulty] = useState<'facil' | 'medio' | 'dificil'>('medio');
  const [selectedOctave, setSelectedOctave] = useState<number | null>(null);

  const [selectedNote, setSelectedNote] = useState<ChromaticNoteButtonInfo>(() => {
    const init = getComfortableChromaticNotes(effectiveRangeData, gender);
    return init.naturalNotes[0] || init.allNotes[0];
  });

  // ─── 4. Sub-Views & Tools ─────────────────────────────────────────
  const [isExtraToolsOpen, setIsExtraToolsOpen] = useState<boolean>(false);
  const [activeSubView, setActiveSubView] = useState<TunerSubView>(null);

  useEffect(() => {
    if (activeSubView) {
      window.scrollTo(0, 0);
    }
  }, [activeSubView]);

  // ─── 5. Pitch Controls Bridge Ref ────────────────────────────────
  const pitchControlsRef = useRef<{
    startTuningMic: () => Promise<boolean>;
    stopTuningMic: () => void;
    resetTugOfWar: (val?: number) => void;
    setGracePeriod: (ms: number) => void;
    setIsLevelFailed: (failed: boolean) => void;
  } | null>(null);

  // ─── 6. Gamified Levels Hook (defined first with live challenge state) ──
  const levelsHook = useAfinadorLevels({
    userNotePool,
    gender,
    userStats,
    onUpdateStats,
    onOpenRecoveryExam,
    onTuningStart: () => { pitchControlsRef.current?.startTuningMic(); },
    onTuningStop: () => { pitchControlsRef.current?.stopTuningMic(); },
    resetTugOfWar: (val) => { pitchControlsRef.current?.resetTugOfWar(val); },
    setGracePeriod: (ms) => { pitchControlsRef.current?.setGracePeriod(ms); },
    setIsLevelFailed: (failed) => { pitchControlsRef.current?.setIsLevelFailed(failed); },
    setTunerMode,
    setDifficulty
  });

  const activeTargetNote =
    tunerMode === 'libre'
      ? selectedNote
      : levelsHook.challengeNotes[levelsHook.challengeIndex] || selectedNote;

  // En modo niveles el teclado sigue automáticamente la octava del reto actual
  const currentKeyboardOctave = useMemo(() => {
    if (tunerMode === 'niveles' && levelsHook.challengeNotes[levelsHook.challengeIndex]) {
      return levelsHook.challengeNotes[levelsHook.challengeIndex].octave;
    }
    return selectedOctave;
  }, [tunerMode, levelsHook.challengeNotes, levelsHook.challengeIndex, selectedOctave]);

  const chromaticData = useMemo(() => {
    return getComfortableChromaticNotes(effectiveRangeData, gender, currentKeyboardOctave ?? undefined);
  }, [effectiveRangeData, gender, currentKeyboardOctave]);

  const { allNotes, naturalNotes, sharpNotes, availableOctaves, currentOctave } = chromaticData;

  const blackKeyPositions = useMemo(
    () => getBlackKeyPositions(sharpNotes),
    [sharpNotes]
  );

  useEffect(() => {
    if (allNotes.length > 0) {
      setSelectedNote(prev => {
        const matching = allNotes.find(b => b.name.toUpperCase() === prev.name.toUpperCase());
        return matching || naturalNotes[0] || allNotes[0];
      });
    }
  }, [allNotes, naturalNotes]);

  // ─── 7. Pitch Detection Hook (receives LIVE challenge target & notes) ─
  const pitchHook = useAfinadorPitch({
    tunerMode,
    selectedNote,
    activeTargetNote,
    selectedDifficulty: levelsHook.activeDifficulty,
    difficulty,
    challengeNotes: levelsHook.challengeNotes,
    challengeIndex: levelsHook.challengeIndex,
    userLives: userStats.lives ?? 1,
    zenMode,
    onUpdateQuestProgress,
    onLoseLife,
    onNoteCompletedInChallenge: levelsHook.handleNoteCompletedInChallenge,
    onOpenRecoveryExam
  });

  // Keep bridge ref pointing to latest pitchHook handlers
  pitchControlsRef.current = {
    startTuningMic: pitchHook.startTuningMic,
    stopTuningMic: pitchHook.stopTuningMic,
    resetTugOfWar: pitchHook.resetTugOfWar,
    setGracePeriod: pitchHook.setGracePeriod,
    setIsLevelFailed: pitchHook.setIsLevelFailed
  };

  const recordListenedNote = useCallback(() => {
    try {
      const prev = parseInt(localStorage.getItem('laclave_notes_listened_total') || '0', 10) || 0;
      localStorage.setItem('laclave_notes_listened_total', String(prev + 1));
    } catch {}
  }, []);

  const handlePlayReferenceNote = useCallback(() => {
    recordListenedNote();
    pitchHook.registerPlayedNote(activeTargetNote.fullName || (activeTargetNote.name + activeTargetNote.octave));
    audioService.pauseMicrophoneForPlayback(2000);
    voicePlayback.playVoiceNote(activeTargetNote, gender, 2.0);
  }, [activeTargetNote, gender, pitchHook, recordListenedNote]);

  const handleSelectOctave = useCallback((oct: number) => {
    setSelectedOctave(oct);
    const newNotes = getComfortableChromaticNotes(effectiveRangeData, gender, oct).allNotes;
    const matching = newNotes.find(n => n.name.toUpperCase() === selectedNote.name.toUpperCase()) || newNotes[0];
    if (matching) {
      setSelectedNote(matching);
      pitchHook.registerPlayedNote(matching.fullName || (matching.name + matching.octave));
      if (tunerMode === 'libre') {
        recordListenedNote();
        audioService.pauseMicrophoneForPlayback(2000);
        voicePlayback.playVoiceNote(
          { name: matching.displayName || matching.name, midi: matching.midi, frequency: matching.frequency, octave: matching.octave },
          gender,
          2.0
        );
      }
    }
  }, [effectiveRangeData, gender, pitchHook, recordListenedNote, selectedNote.name, tunerMode]);

  const handleSelectNote = (note: ChromaticNoteButtonInfo) => {
    if (tunerMode === 'niveles') {
      const isTarget = activeTargetNote.midi != null && note.midi != null ? activeTargetNote.midi === note.midi : activeTargetNote.name.toUpperCase() === note.name.toUpperCase();
      if (!isTarget) return;
      recordListenedNote();
      pitchHook.registerPlayedNote(activeTargetNote.fullName || (activeTargetNote.name + activeTargetNote.octave));
      audioService.pauseMicrophoneForPlayback(2000);
      voicePlayback.playVoiceNote(activeTargetNote, gender, 2.0);
      return;
    }

    setSelectedNote(note);
    setSelectedOctave(note.octave);
    pitchHook.setIsPitchMatched(false);
    pitchHook.setDetectedPitch(null);
    recordListenedNote();
    pitchHook.registerPlayedNote(note.fullName || (note.name + note.octave));
    audioService.pauseMicrophoneForPlayback(2000);
    voicePlayback.playVoiceNote(
      { name: note.displayName || note.name, midi: note.midi, frequency: note.frequency, octave: note.octave },
      gender,
      2.0
    );
  };

  const handleSaveManualRange = (data: {
    classification: string; noteMin: string; noteMax: string; minHz: number; maxHz: number; gender: 'masculino' | 'femenino';
  }) => {
    // El género viaja con el rango: la expansión automática lo usa para reclasificar la voz
    const rangeData = { classification: data.classification, noteMin: data.noteMin, noteMax: data.noteMax, minHz: data.minHz, maxHz: data.maxHz, gender: data.gender };
    setEffectiveRangeData(rangeData);
    setGender(data.gender);
    setIsRangeRequiredModalOpen(false);

    try {
      localStorage.setItem('laclave_vocal_range_saved', JSON.stringify(rangeData));
      localStorage.setItem('laclave_vocal_range_classification', data.classification);
      localStorage.setItem('laclave_voice_gender', data.gender);
    } catch {}
    markVocalRangeCheckCompleted();

    if (onUpdateStats) {
      onUpdateStats({
        vocalRange: data.classification,
        vocalRangeData: rangeData
      });
    }
  };

  // Passive countdown for 0 lives
  const [timeToNextLife, setTimeToNextLife] = useState<{ remainingMs: number; formatted: string }>(() =>
    getTimeToNextLife(userStats)
  );

  useEffect(() => {
    if ((userStats.lives ?? 1) > 0) return;
    setTimeToNextLife(getTimeToNextLife(userStats));
    const timer = setInterval(() => {
      setTimeToNextLife(getTimeToNextLife(userStats));
    }, 1000);
    return () => clearInterval(timer);
  }, [userStats.lives, userStats.lastLifeLostAt]);

  useEffect(() => {
    if ((userStats.lives ?? 1) <= 0 && pitchHook.isTuningActive) {
      pitchHook.stopTuningMic();
    }
  }, [userStats.lives, pitchHook.isTuningActive, pitchHook.stopTuningMic]);

  // Cleanly stop tuner mic and level timers when navigating into any subview (e.g. tesitura, escalas)
  useEffect(() => {
    if (activeSubView) {
      levelsHook.clearLevelTimers();
      if (pitchHook.isTuningActive) {
        pitchHook.stopTuningMic();
      }
    }
  }, [activeSubView, pitchHook.isTuningActive, pitchHook.stopTuningMic, levelsHook.clearLevelTimers]);

  useEffect(() => {
    return () => {
      audioService.stopMicrophone(true);
      voicePlayback.stopActiveSound();
    };
  }, []);

  const isRhythmActive =
    tunerMode === 'niveles' &&
    levelsHook.activeDifficulty !== 'Calentamiento' &&
    difficultyLevels[levelsHook.activeDifficulty as ChallengeDifficulty]?.[levelsHook.currentLevel - 1] === 0;

  const rhythmConfig = getRhythmChallengeConfig(levelsHook.activeDifficulty, levelsHook.currentLevel);

  // El desafío entrega la XP segundos después de empezar: sumar sobre la XP actual, no la de entonces
  const latestXpRef = useRef<number>(userStats.xp || 0);
  useEffect(() => {
    latestXpRef.current = userStats.xp || 0;
  }, [userStats.xp]);

  // ─── 7. Early Returns for Sub-Views ───────────────────────────────
  if (activeSubView) {
    return (
      <TunerSubViewsOrchestrator
        activeSubView={activeSubView}
        onClose={() => {
          // Las insignias de la evaluación de voz se entregan al cerrarla
          if (activeSubView === 'evaluacion') onUpdateStats?.({});
          setActiveSubView(null);
        }}
        onGrantXp={(amount) => {
          if (onUpdateStats) {
            onUpdateStats({ xp: latestXpRef.current + amount });
          }
        }}
        onSaveVocalRange={(rangeData) => {
          setEffectiveRangeData(rangeData);
          if (rangeData.gender) {
            setGender(rangeData.gender);
            try { localStorage.setItem('laclave_voice_gender', rangeData.gender); } catch {}
            voicePlayback.preloadNotes(rangeData.gender);
          }
          setIsRangeRequiredModalOpen(false);
          if (onUpdateStats) {
            onUpdateStats({
              vocalRange: rangeData.classification,
              vocalRangeData: rangeData
            });
          }
        }}
      />
    );
  }

  // ─── 8. Main View Render ─────────────────────────────────────────
  return (
    <div className="pb-6 pt-0 px-2 sm:px-4 max-w-md mx-auto space-y-2 sm:space-y-2.5 animate-fadeIn relative -mt-4 sm:-mt-3">
      {/* ─── Modals Group (Calibration, Level Select, Win, Defeat, Video) ─── */}
      <TunerModals
        isRangeRequiredModalOpen={isRangeRequiredModalOpen && !isTourActive()}
        onStartAssessment={() => {
          setIsRangeRequiredModalOpen(false);
          setActiveSubView('tesitura');
        }}
        onManualSelectRange={handleSaveManualRange}
        isLevelSelectOpen={levelsHook.isLevelSelectOpen}
        onCloseLevelSelect={() => levelsHook.setIsLevelSelectOpen(false)}
        selectedDifficulty={levelsHook.selectedDifficulty}
        onSelectDifficulty={levelsHook.setSelectedDifficulty}
        onStartLevel={levelsHook.startLevel}
        levelProgress={levelsHook.levelProgress}
        userStreak={userStats.streak || 0}
        isWinModalOpen={levelsHook.isWinModalOpen}
        currentLevel={levelsHook.currentLevelRef.current || levelsHook.currentLevel}
        winStars={levelsHook.winStars}
        winXp={levelsHook.winXp}
        onNextLevel={levelsHook.handleNextLevel}
        onReplayLevel={() => levelsHook.startLevel(levelsHook.activeDifficultyRef.current, levelsHook.currentLevelRef.current)}
        onCloseWinModal={() => {
          levelsHook.setIsWinModalOpen(false);
          levelsHook.setIsLevelSelectOpen(true);
        }}
        isLevelFailed={pitchHook.isLevelFailed}
        userLives={userStats.lives ?? 1}
        onRetryLevel={() => {
          pitchHook.setIsLevelFailed(false);
          levelsHook.startLevel(levelsHook.activeDifficulty, levelsHook.currentLevel);
        }}
        onExitLevelToLibre={() => {
          levelsHook.clearLevelTimers();
          pitchHook.setIsLevelFailed(false);
          setTunerMode('libre');
        }}
        onOpenRecoveryExam={onOpenRecoveryExam}
        onOpenStore={onOpenStore}
        showEasyWinVideo={levelsHook.showEasyWinVideo}
        onCloseEasyWinVideo={() => {
          levelsHook.setShowEasyWinVideo(false);
          levelsHook.setIsLevelSelectOpen(true);
        }}
        zenMode={zenMode}
      />

      {/* Vocal Range Mini Header */}
      {effectiveRangeData && (
        <div className="flex items-center justify-between px-2 py-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-medium">
          <div className="flex items-center gap-1.5">
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${zenMode ? 'bg-[#e5b83b]' : 'bg-indigo-500'}`} />
            <span>
              Tesitura: <strong className="font-bold text-slate-700 dark:text-slate-300">{effectiveRangeData.classification}</strong>{' '}
              <span className="opacity-75">({effectiveRangeData.noteMin} - {effectiveRangeData.noteMax})</span>
            </span>
          </div>
          <button
            onClick={() => setActiveSubView('tesitura')}
            className={`text-[10px] font-bold hover:underline transition-colors cursor-pointer ${
              zenMode ? 'text-[#e5b83b] hover:text-[#f5d56b]' : 'text-indigo-500 hover:text-indigo-600 dark:hover:text-indigo-400'
            }`}
          >
            Recalibrar
          </button>
        </div>
      )}

      {/* ─── 0-Lives Locked Gate or Active Tuner/Rhythm View ─── */}
      {(userStats.lives ?? 1) <= 0 ? (
        <TunerLivesLockedGate
          timeToNextLifeFormatted={timeToNextLife.formatted}
          onOpenRecoveryExam={onOpenRecoveryExam}
          onOpenStore={onOpenStore}
          zenMode={zenMode}
        />
      ) : isRhythmActive ? (
        <TunerRhythmView
          key={levelsHook.levelRunId}
          level={levelsHook.currentLevel}
          pattern={rhythmConfig.pattern}
          bpm={rhythmConfig.bpm}
          onSuccess={(score) => levelsHook.handleLevelVictory(score)}
          onFail={() => {
            if (onLoseLife) {
              onLoseLife('tuner');
            }
          }}
          onExit={() => {
            levelsHook.clearLevelTimers();
            setTunerMode('libre');
          }}
        />
      ) : (
        <>
          {/* ─── Tuner Visualizer Card ─── */}
          <TunerSphereCard
            tunerMode={tunerMode}
            selectedDifficulty={levelsHook.activeDifficulty}
            currentLevel={levelsHook.currentLevel}
            comboCount={levelsHook.comboCount}
            showComboAnimation={levelsHook.showComboAnimation}
            activeTargetNote={activeTargetNote}
            gender={gender}
            isTuningActive={pitchHook.isTuningActive}
            detectedPitch={pitchHook.detectedPitch}
            targetFreq={activeTargetNote.frequency}
            volume={pitchHook.volume}
            tuningStatusMsg={pitchHook.tuningStatusMsg}
            isPitchMatched={pitchHook.isPitchMatched}
            ringProgress={pitchHook.ringProgress}
            sphereStyle={pitchHook.sphereStyle}
            badgeBorderColor={pitchHook.badgeBorderColor}
            statusTextColor={pitchHook.statusTextColor}
            statusIcon={pitchHook.statusIcon}
            challengeIndex={levelsHook.challengeIndex}
            challengeNotes={levelsHook.challengeNotes}
            toggleTuning={pitchHook.toggleTuning}
            onPlayReferenceNote={handlePlayReferenceNote}
            onExitLevelToLibre={() => {
              audioService.playClickSound();
              levelsHook.clearLevelTimers();
              pitchHook.stopTuningMic();
              setTunerMode('libre');
            }}
            darkMode={darkMode}
            zenMode={zenMode}
          />

          {/* ─── Chromatic Piano Keyboard ─── */}
          <ChromaticKeyboard
            tunerMode={tunerMode}
            selectedNote={selectedNote}
            activeTargetNote={activeTargetNote}
            naturalNotes={naturalNotes}
            blackKeyPositions={blackKeyPositions}
            challengeNotes={levelsHook.challengeNotes}
            completedChallengeNotes={levelsHook.completedChallengeNotes}
            challengeIndex={levelsHook.challengeIndex}
            onSelectNote={handleSelectNote}
            difficulty={difficulty}
            onSelectDifficulty={(d, targetDiff) => {
              audioService.playClickSound();
              if ((userStats.lives ?? 1) <= 0) {
                if (onOpenRecoveryExam) onOpenRecoveryExam();
                return;
              }
              setDifficulty(d);
              levelsHook.setSelectedDifficulty(targetDiff);
              levelsHook.setIsLevelSelectOpen(true);
            }}
            isTuningActive={pitchHook.isTuningActive}
            onToggleTuning={pitchHook.toggleTuning}
            zenMode={zenMode}
            gender={gender}
            availableOctaves={availableOctaves}
            currentOctave={currentOctave}
            onSelectOctave={handleSelectOctave}
          />

          {/* ─── Pitch Stability Chart ─── */}
          <PitchStabilityChart
            isTuningActive={pitchHook.isTuningActive}
            detectedPitch={pitchHook.detectedPitch}
            targetFrequency={activeTargetNote.frequency}
            targetNoteName={activeTargetNote.name}
            toleranceCents={pitchHook.toleranceCents}
            darkMode={darkMode}
          />
        </>
      )}

      {/* ─── Accordion: Practice Apparatus & Tools ─── */}
      <TunerToolsAccordion
        isOpen={isExtraToolsOpen}
        onToggleOpen={() => setIsExtraToolsOpen(prev => !prev)}
        onSelectTool={(tool) => setActiveSubView(tool)}
        zenMode={zenMode}
      />

      {/* ─── Precision History Section ─── */}
      <TunerHistorySection
        tunedHistory={pitchHook.tunedHistory}
        onClearHistory={pitchHook.clearHistory}
        zenMode={zenMode}
      />
    </div>
  );
};
