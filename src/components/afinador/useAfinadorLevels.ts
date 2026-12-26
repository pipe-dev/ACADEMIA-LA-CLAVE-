import { useState, useRef, useEffect, useCallback } from 'react';
import { UserStats } from '../../types';
import {
  Difficulty,
  ChallengeDifficulty,
  ProgressState,
  difficultySettings,
  difficultyLevels,
  generateChallenge,
  generateIntervalChallenge,
  melodies
} from '../../data/tunerLevelsData';
import { NoteInfo, voicePlayback, getOctaveIndicator, VOCAL_AUDIO_LIMITS } from '../../utils/voicePlaybackService';
import { audioService } from '../../utils/audioService';
import { emitStreakEligibleAction } from '../../utils/streakPrompt';
import { emitQuestEvent } from '../../utils/dailyQuestsEngine';
import { LOCAL_PROGRESS_HYDRATED_EVENT } from '../../utils/accountStorage';

function loadStoredTunerProgress(): ProgressState {
  const fallback: ProgressState = { Calentamiento: {}, Fácil: {}, Medio: {}, Difícil: {}, Maestro: {} };
  try {
    const saved = localStorage.getItem('laclave_tuner_progress_v2');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === 'object') {
        return {
          Calentamiento: parsed['Calentamiento'] || {},
          Fácil: parsed['Fácil'] || {},
          Medio: parsed['Medio'] || {},
          Difícil: parsed['Difícil'] || {},
          Maestro: parsed['Maestro'] || {}
        };
      }
    }
  } catch {}
  return fallback;
}

interface UseAfinadorLevelsParams {
  userNotePool: NoteInfo[];
  gender: 'masculino' | 'femenino';
  userStats: UserStats;
  onUpdateStats?: (updated: Partial<UserStats>) => void;
  onOpenRecoveryExam?: () => void;
  onTuningStart: () => void;
  onTuningStop: () => void;
  resetTugOfWar: (val?: number) => void;
  setGracePeriod: (ms: number) => void;
  setIsLevelFailed: (failed: boolean) => void;
  setTunerMode: (mode: 'libre' | 'niveles') => void;
  setDifficulty: (diff: 'facil' | 'medio' | 'dificil') => void;
}

export function useAfinadorLevels({
  userNotePool,
  gender,
  userStats,
  onUpdateStats,
  onOpenRecoveryExam,
  onTuningStart,
  onTuningStop,
  resetTugOfWar,
  setGracePeriod,
  setIsLevelFailed,
  setTunerMode,
  setDifficulty
}: UseAfinadorLevelsParams) {
  const [comboCount, setComboCount] = useState<number>(0);
  const [showComboAnimation, setShowComboAnimation] = useState<boolean>(false);
  const lastMatchTimeRef = useRef<number>(0);
  const [selectedDifficulty, setSelectedDifficulty] = useState<Difficulty>('Fácil');
  const [currentLevel, setCurrentLevel] = useState<number>(1);
  const [challengeNotes, setChallengeNotes] = useState<NoteInfo[]>([]);
  const [challengeIndex, setChallengeIndex] = useState<number>(0);
  const [completedChallengeNotes, setCompletedChallengeNotes] = useState<Set<number>>(new Set());

  const [isLevelSelectOpen, setIsLevelSelectOpen] = useState<boolean>(false);
  const [isWinModalOpen, setIsWinModalOpen] = useState<boolean>(false);
  const [winStars, setWinStars] = useState<number>(3);
  const [winXp, setWinXp] = useState<number>(25);
  const [showEasyWinVideo, setShowEasyWinVideo] = useState<boolean>(false);
  const isLevelWonRef = useRef<boolean>(false);
  const isRhythmLevelRef = useRef<boolean>(false);
  const levelTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearLevelTimers = useCallback(() => {
    levelTimersRef.current.forEach(clearTimeout);
    levelTimersRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      clearLevelTimers();
    };
  }, [clearLevelTimers]);

  const [levelProgress, setLevelProgress] = useState<ProgressState>(loadStoredTunerProgress);

  // La sincronización con la nube puede restaurar el progreso después de montar la vista
  useEffect(() => {
    const handleHydrated = () => setLevelProgress(loadStoredTunerProgress());
    window.addEventListener(LOCAL_PROGRESS_HYDRATED_EVENT, handleHydrated);
    return () => window.removeEventListener(LOCAL_PROGRESS_HYDRATED_EVENT, handleHydrated);
  }, []);

  // Dificultad del nivel en curso: las pestañas solo cambian la que se está mirando en el selector
  const [activeDifficulty, setActiveDifficulty] = useState<Difficulty>('Fácil');
  const activeDifficultyRef = useRef<Difficulty>('Fácil');
  // Cada inicio de nivel (incluido "Repetir") monta una vista de ritmo nueva
  const [levelRunId, setLevelRunId] = useState<number>(0);

  const challengeNotesRef = useRef(challengeNotes);
  const challengeIndexRef = useRef(challengeIndex);
  const selectedDifficultyRef = useRef(selectedDifficulty);
  const currentLevelRef = useRef(currentLevel);
  const userStatsRef = useRef(userStats);

  useEffect(() => { challengeNotesRef.current = challengeNotes; }, [challengeNotes]);
  useEffect(() => { challengeIndexRef.current = challengeIndex; }, [challengeIndex]);
  useEffect(() => { selectedDifficultyRef.current = selectedDifficulty; }, [selectedDifficulty]);
  useEffect(() => { currentLevelRef.current = currentLevel; }, [currentLevel]);
  useEffect(() => { userStatsRef.current = userStats; }, [userStats]);

  const handleLevelVictory = useCallback(
    (calculatedScore = 100) => {
      clearLevelTimers();
      onTuningStop();
      isLevelWonRef.current = true;
      // Nivel ganado: suspender aciertos y penalizaciones hasta iniciar otro (evita XP repetida o vidas perdidas)
      setGracePeriod(Number.POSITIVE_INFINITY);
      emitStreakEligibleAction();
      emitQuestEvent('LEVEL_COMPLETED', 1);

      const starsEarned = calculatedScore >= 95 ? 3 : calculatedScore >= 80 ? 2 : 1;
      const xp = starsEarned * 15;
      setWinStars(starsEarned);
      setWinXp(xp);
      setIsWinModalOpen(true);

      const activeDiff = activeDifficultyRef.current;
      const activeLvl = currentLevelRef.current;
      setSelectedDifficulty(activeDiff);
      selectedDifficultyRef.current = activeDiff;

      setLevelProgress(prev => {
        const currentBest = prev[activeDiff]?.[activeLvl] || 0;
        const newProgress: ProgressState = {
          ...prev,
          [activeDiff]: {
            ...prev[activeDiff],
            [activeLvl]: Math.max(currentBest, starsEarned)
          }
        };
        try {
          localStorage.setItem('laclave_tuner_progress_v2', JSON.stringify(newProgress));
        } catch {}
        return newProgress;
      });

      if (onUpdateStats) {
        onUpdateStats({
          xp: (userStatsRef.current.xp || 0) + xp,
        });
      }
    },
    [clearLevelTimers, onTuningStop, setGracePeriod, onUpdateStats]
  );

  const handleNoteCompletedInChallenge = useCallback(() => {
    voicePlayback.playCompletionChime();
    emitQuestEvent('NOTE_TUNED', 1);
    setCompletedChallengeNotes(prev => new Set(prev).add(challengeIndexRef.current));
    resetTugOfWar(50);
    setGracePeriod(2600);

    const now = Date.now();
    if (now - lastMatchTimeRef.current < 4500) {
      setComboCount(prev => {
        const next = prev + 1;
        try {
          const prevMax = parseInt(localStorage.getItem('laclave_tuner_max_combo') || '0', 10) || 0;
          if (next > prevMax) {
            localStorage.setItem('laclave_tuner_max_combo', String(next));
          }
        } catch {}
        if (next >= 3) {
          setShowComboAnimation(true);
          const comboTimer = setTimeout(() => setShowComboAnimation(false), 2000);
          levelTimersRef.current.push(comboTimer);
        }
        return next;
      });
    } else {
      setComboCount(1);
    }
    lastMatchTimeRef.current = now;

    const nextIdx = challengeIndexRef.current + 1;
    if (nextIdx < challengeNotesRef.current.length) {
      setChallengeIndex(nextIdx);
      challengeIndexRef.current = nextIdx;
      audioService.pauseMicrophoneForPlayback(2600);
      const nextNoteTimer = setTimeout(() => {
        const nextNote = challengeNotesRef.current[nextIdx];
        if (nextNote) {
          voicePlayback.playVoiceNote(nextNote, gender, 1.5);
        }
      }, 500);
      levelTimersRef.current.push(nextNoteTimer);
    } else {
      handleLevelVictory();
    }
  }, [gender, handleLevelVictory, lastMatchTimeRef, resetTugOfWar, setComboCount, setGracePeriod, setShowComboAnimation]);

  const startLevel = useCallback(
    (diff: Difficulty, lvl: number) => {
      if ((userStats.lives ?? 1) <= 0) {
        if (onOpenRecoveryExam) onOpenRecoveryExam();
        return;
      }
      isLevelWonRef.current = false;
      setTunerMode('niveles');
      setLevelRunId(prev => prev + 1);
      setSelectedDifficulty(diff);
      selectedDifficultyRef.current = diff;
      setActiveDifficulty(diff);
      activeDifficultyRef.current = diff;
      if (diff === 'Fácil') setDifficulty('facil');
      else if (diff === 'Medio') setDifficulty('medio');
      else if (diff === 'Difícil' || diff === 'Maestro') setDifficulty('dificil');

      setCurrentLevel(lvl);
      currentLevelRef.current = lvl;
      setIsLevelSelectOpen(false);
      setIsWinModalOpen(false);
      setCompletedChallengeNotes(new Set());
      setChallengeIndex(0);
      challengeIndexRef.current = 0;
      resetTugOfWar(50);
      setIsLevelFailed(false);

      const diffArray = difficultyLevels[diff as ChallengeDifficulty];
      const isRhythm = diff !== 'Calentamiento' && diffArray && diffArray[lvl - 1] === 0;

      isRhythmLevelRef.current = Boolean(isRhythm);
      if (isRhythm) {
        clearLevelTimers();
        audioService.stopMicrophone();
        onTuningStop();
        return;
      }

      let notes: NoteInfo[] = [];
      if (diff === 'Medio' && (lvl === 1 || lvl % 2 === 0)) {
        notes = generateIntervalChallenge(lvl, userNotePool);
      } else if (diff === 'Fácil' && (lvl === 4 || lvl === 6)) {
        const melodyKey = lvl === 4 ? 'twinkle' : 'maryHadALamb';
        const m = melodies[melodyKey] || melodies.twinkle;
        const minOffset = Math.min(...m.map(item => item.midi - 60));
        const maxOffset = Math.max(...m.map(item => item.midi - 60));
        const limits = VOCAL_AUDIO_LIMITS[gender] || VOCAL_AUDIO_LIMITS.masculino;
        const poolMin = userNotePool[0]?.midi ?? limits.minMidi;
        const poolMax = userNotePool[userNotePool.length - 1]?.midi ?? limits.maxMidi;
        const midPoolMidi = userNotePool[Math.floor(userNotePool.length / 2)]?.midi || Math.floor((limits.minMidi + limits.maxMidi) / 2);
        let safeBase = midPoolMidi;
        if (poolMax - maxOffset >= poolMin - minOffset) {
          safeBase = Math.max(poolMin - minOffset, Math.min(poolMax - maxOffset, midPoolMidi));
        } else {
          safeBase = Math.max(limits.minMidi - minOffset, Math.min(limits.maxMidi - maxOffset, midPoolMidi));
        }
        notes = m.map(item => {
          const midi = safeBase + (item.midi - 60);
          const name = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'][midi % 12];
          const letter = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][midi % 12];
          const octave = Math.floor(midi / 12) - 1;
          const frequency = Math.round(440 * Math.pow(2, (midi - 69) / 12) * 100) / 100;
          return { name, letter, octave, frequency, fullName: `${name}${octave}`, midi, octaveArrow: getOctaveIndicator(octave, gender) };
        });
      } else {
        const noteCount = diff === 'Calentamiento' ? 4 : (diffArray ? diffArray[lvl - 1] || 4 : 4);
        notes = generateChallenge(noteCount, userNotePool);
      }

      clearLevelTimers();
      setChallengeNotes(notes);
      challengeNotesRef.current = notes;
      onTuningStart();
      const playbackPauseMs =
        diff === 'Difícil' && lvl % 3 === 0 && notes.length > 0
          ? notes.length * 1400 + 600
          : 2400;
      setGracePeriod(playbackPauseMs + 400);
      audioService.pauseMicrophoneForPlayback(playbackPauseMs);

      if (diff === 'Difícil' && lvl % 3 === 0 && notes.length > 0) {
        notes.forEach((n, idx) => {
          const noteTimer = setTimeout(() => {
            voicePlayback.playVoiceNote(n, gender, 1.2);
          }, idx * 1400);
          levelTimersRef.current.push(noteTimer);
        });
        const endCueTimer = setTimeout(() => {
          audioService.playSoftDing();
        }, notes.length * 1400 + 400);
        levelTimersRef.current.push(endCueTimer);
      } else if (notes.length > 0) {
        const introTimer = setTimeout(() => {
          voicePlayback.playVoiceNote(notes[0], gender, 1.8);
        }, 350);
        levelTimersRef.current.push(introTimer);
      }
    },
    [clearLevelTimers, userStats.lives, onOpenRecoveryExam, setTunerMode, setDifficulty, resetTugOfWar, setIsLevelFailed, setGracePeriod, onTuningStop, userNotePool, onTuningStart, gender]
  );

  // Un nivel ya ganado no puntúa más: cerrar el menú sin elegir otro devuelve al Modo Libre
  const closeLevelSelect = useCallback(() => {
    setIsLevelSelectOpen(false);
    if (!isLevelWonRef.current) return;
    isLevelWonRef.current = false;
    setTunerMode('libre');
    setGracePeriod(0);
    // El nivel se cantaba con el micrófono abierto: seguir practicando sin tener que activarlo otra vez
    if (!isRhythmLevelRef.current) onTuningStart();
  }, [setTunerMode, setGracePeriod, onTuningStart]);

  const handleNextLevel = useCallback(() => {
    const activeDiff = activeDifficultyRef.current;
    const activeLvl = currentLevelRef.current;
    const maxLvl = difficultySettings[activeDiff]?.levelCount || 12;

    if (activeDiff === 'Fácil' && activeLvl >= maxLvl) {
      setShowEasyWinVideo(true);
      setIsWinModalOpen(false);
      return;
    }
    setIsWinModalOpen(false);
    if (activeLvl < maxLvl) {
      startLevel(activeDiff, activeLvl + 1);
    } else {
      setIsLevelSelectOpen(true);
    }
  }, [startLevel]);

  return {
    selectedDifficulty,
    setSelectedDifficulty,
    activeDifficulty,
    activeDifficultyRef,
    levelRunId,
    currentLevel,
    setCurrentLevel,
    currentLevelRef,
    selectedDifficultyRef,
    challengeNotes,
    challengeIndex,
    completedChallengeNotes,
    comboCount,
    setComboCount,
    showComboAnimation,
    setShowComboAnimation,
    lastMatchTimeRef,
    isLevelSelectOpen,
    setIsLevelSelectOpen,
    isWinModalOpen,
    setIsWinModalOpen,
    winStars,
    winXp,
    showEasyWinVideo,
    setShowEasyWinVideo,
    levelProgress,
    startLevel,
    clearLevelTimers,
    handleNoteCompletedInChallenge,
    handleLevelVictory,
    handleNextLevel,
    closeLevelSelect
  };
}
