import { useState, useEffect, useCallback, useRef } from 'react';
import { UserStats, DailyQuest, TabType } from '../../types';
import { INITIAL_USER_STATS } from '../../data/academyData';
import { evaluateBadges } from '../../utils/badgeHelper';
import { calculatePassiveRecharge } from '../../utils/livesEngine';
import { calculateLevelFromXP, getLifetimeXp } from '../../utils/levelHelper';
import {
  getTodayStr,
  getLocalCalendarDate,
  isStreakLitToday,
  subscribeStreakEligibleAction,
  STREAK_CLAIMED_KEY,
  LEGACY_STREAK_KEY,
  MAX_STREAK_FREEZES,
  getStoredStreakFreezes,
  setStoredStreakFreezes,
} from '../../utils/streakPrompt';
import { hasPracticedForStreak, isPracticingNow, tickPracticeSecond } from '../../utils/practiceTime';
import { isTourActive, isTourPendingOrActive } from '../../utils/tour';
import { recordDayPracticeMinutes } from '../../utils/calendarWeekHelper';
import { recordDailyXpGain, recordDailyXpSnapshot } from '../../utils/xpEvolutionHelper';
import {
  loadDailyQuestsState,
  saveDailyQuestsState,
  parseDailyQuestsState,
  generateDailyQuests,
  processQuestProgress,
  subscribeQuestEvent,
  emitQuestEvent,
  DailyQuestsState,
  BONUS_CHEST_REWARD,
} from '../../utils/dailyQuestsEngine';
import { audioService } from '../../utils/audioService';
import { ToastItem } from '../ToastNotification';
import { useLivesState } from './useLivesState';
import { useUnitProgression } from './useUnitProgression';

interface UseGlobalGameStateParams {
  activeTab: TabType;
  isOnline: boolean;
  onOpenUnit1Celebration: () => void;
  onOpenUnit2Celebration: () => void;
  onOpenUnit3Celebration: () => void;
  onOpenUnit4Celebration: () => void;
  onSetActiveTab: (tab: TabType) => void;
}

export function useGlobalGameState({
  activeTab,
  isOnline,
  onOpenUnit1Celebration,
  onOpenUnit2Celebration,
  onOpenUnit3Celebration,
  onOpenUnit4Celebration,
  onSetActiveTab,
}: UseGlobalGameStateParams) {
  // Toast Notifications State with strict deduplication
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const addToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
    setToasts((prev) => {
      const isDuplicate = prev.some(
        (t) => t.type === toast.type && t.title === toast.title && t.description === toast.description
      );
      if (isDuplicate) return prev;
      const id = `toast-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      return [...prev, { ...toast, id }];
    });
  }, []);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Load persisted user stats with passive recharge applied (v6 for zero-absolute 50 authentic badges reset)
  const [userStats, setUserStats] = useState<UserStats>(() => {
    const today = getTodayStr();
    try {
      const savedV6 = localStorage.getItem('laclave_user_stats_v6');
      if (savedV6) {
        const stored = JSON.parse(savedV6);
        // El login y el Splash pueden dejar stats parciales ({ name, isConfigured }): completar con los valores iniciales
        const parsed: UserStats = {
          ...INITIAL_USER_STATS,
          ...(stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}),
        };
        if (typeof parsed.xp !== 'number' || !Number.isFinite(parsed.xp)) parsed.xp = 0;
        const recharged = calculatePassiveRecharge(parsed);
        const isToday = recharged.lastPracticeDate === today;
        const resolvedFreezes = Math.min(
          MAX_STREAK_FREEZES,
          Math.max(recharged.streakFreezes ?? 0, getStoredStreakFreezes())
        );
        setStoredStreakFreezes(resolvedFreezes);
        const normalized: UserStats = {
          ...recharged,
          streakFreezes: resolvedFreezes,
          todayPracticeMinutes: isToday ? (recharged.todayPracticeMinutes || 0) : 0,
          lastPracticeDate: today,
          dailyGoalMinutes: recharged.dailyGoalMinutes || 15,
        };
        const lvl = calculateLevelFromXP(getLifetimeXp(normalized));
        normalized.level = lvl.level;
        normalized.levelTitle = lvl.levelTitle;
        normalized.maxXP = lvl.maxXP;

        return {
          ...normalized,
          badges: evaluateBadges(normalized),
        };
      } else {
        // Absolute zero reset: purge legacy v5/v4 stats containing 175 dummy badges
        localStorage.removeItem('laclave_user_stats_v5');
        localStorage.removeItem('laclave_user_stats_v4');
        localStorage.removeItem('laclave_seen_progress_news_v2');
      }
    } catch {}

    const initialWithToday: UserStats = {
      ...INITIAL_USER_STATS,
      todayPracticeMinutes: 0,
      lastPracticeDate: today,
      dailyGoalMinutes: 15,
    };
    return {
      ...initialWithToday,
      badges: evaluateBadges(initialWithToday),
    };
  });

  // Load persisted daily quests with deterministic rotation & chest bonus (Enfoque A)
  const [dailyQuestsState, setDailyQuestsState] = useState<DailyQuestsState>(() => {
    return loadDailyQuestsState();
  });

  const userStatsRef = useRef<UserStats>(userStats);
  useEffect(() => {
    userStatsRef.current = userStats;
  }, [userStats]);

  const dailyQuestsStateRef = useRef<DailyQuestsState>(dailyQuestsState);
  useEffect(() => {
    dailyQuestsStateRef.current = dailyQuestsState;
  }, [dailyQuestsState]);

  const quests = dailyQuestsState.quests;
  const bonusChestClaimed = dailyQuestsState.bonusChestClaimed;
  const bonusChestReward = dailyQuestsState.bonusChestReward || BONUS_CHEST_REWARD;

  // Track seen unlocked badges and completed quests for notification badge on BottomNav
  const [seenProgressCount, setSeenProgressCount] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('laclave_seen_progress_news_v2');
      if (saved !== null) return parseInt(saved, 10);
    } catch {}
    return 0;
  });

  const totalUnlockedBadges = (userStats.badges || []).filter((b) => b.unlocked).length;
  const totalCompletedQuests =
    quests.filter((q) => q.completed && !q.claimed).length +
    (quests.every((q) => q.completed) && !bonusChestClaimed ? 1 : 0);
  const totalProgressNews = totalUnlockedBadges + totalCompletedQuests;
  const progressBadgeCount = Math.max(0, totalProgressNews - seenProgressCount);

  // Clear unseen news count when activeTab === 'progreso'
  // Si el total baja (misiones nuevas cada día), lo visto baja con él: si no, taparía los avisos siguientes
  useEffect(() => {
    if (totalProgressNews < seenProgressCount || (activeTab === 'progreso' && totalProgressNews !== seenProgressCount)) {
      setSeenProgressCount(totalProgressNews);
      try {
        localStorage.setItem('laclave_seen_progress_news_v2', String(totalProgressNews));
      } catch {}
    }
  }, [activeTab, totalProgressNews, seenProgressCount]);

  // Sync userStats to localStorage
  useEffect(() => {
    localStorage.setItem('laclave_user_stats_v6', JSON.stringify(userStats));
    recordDailyXpSnapshot(userStats.xp || 0);
  }, [userStats]);

  // Dynamic Vocal Range auto-expansion listener: updates userStats & celebrates milestones
  useEffect(() => {
    const handleRangeUpdate = (event: Event) => {
      const customEvent = event as CustomEvent;
      const detail = customEvent.detail;
      if (!detail?.newRange) return;

      const newRange = detail.newRange;
      const result = detail.result;

      setUserStats((prev) => ({
        ...prev,
        vocalRange: newRange.classification,
        vocalRangeData: newRange,
      }));

      if (result?.expanded) {
        audioService.play3StarFanfare();
        const direction = result.expandedMax
          ? `aguda (${result.newMaxNote})`
          : `grave (${result.newMinNote})`;
        addToast({
          type: 'quest',
          title: '¡Expansión de Rango Vocal! 🎉',
          description: `¡Tu voz ha alcanzado la nota ${direction}! Tu tesitura ahora abarca ${result.newOctaves} octavas.`,
        });
      }
    };

    window.addEventListener('laclave_vocal_range_updated', handleRangeUpdate);
    return () => window.removeEventListener('laclave_vocal_range_updated', handleRangeUpdate);
  }, [addToast]);

  // Subscribe to Global Quest Events (Afinador, Academia, Karaoke, Biometría)
  useEffect(() => {
    return subscribeQuestEvent((type, amount) => {
      // Pasada la medianoche el avance cuenta para las misiones de hoy, no para las de ayer
      const currentQuestsState =
        dailyQuestsStateRef.current.date === getTodayStr() ? dailyQuestsStateRef.current : loadDailyQuestsState();
      const { updatedQuests, newlyCompleted } = processQuestProgress(currentQuestsState.quests, type, amount);
      const nextState: DailyQuestsState = {
        ...currentQuestsState,
        quests: updatedQuests,
      };
      dailyQuestsStateRef.current = nextState;
      saveDailyQuestsState(nextState);
      setDailyQuestsState(nextState);

      if (newlyCompleted.length > 0) {
        audioService.playBadgeUnlockedSound();
        newlyCompleted.forEach((q) => {
          addToast({
            type: 'quest',
            title: '¡Misión Diaria Completada!',
            description: `"${q.title}" (Reclama +${q.xpReward} XP)`,
            xpReward: q.xpReward,
          });
        });
      }
    });
  }, [addToast]);

  // Daily rotation check at midnight or when tab gets focused
  useEffect(() => {
    const checkDateChange = () => {
      const today = getTodayStr();
      setDailyQuestsState((prev) => {
        if (prev.date !== today) {
          return loadDailyQuestsState();
        }
        return prev;
      });
    };

    window.addEventListener('focus', checkDateChange);
    document.addEventListener('visibilitychange', checkDateChange);
    const interval = setInterval(checkDateChange, 30000);
    return () => {
      window.removeEventListener('focus', checkDateChange);
      document.removeEventListener('visibilitychange', checkDateChange);
      clearInterval(interval);
    };
  }, []);

  // Streak prompt overlay: appears strictly ONCE per local calendar day if not ignited
  const [streakPromptOpen, setStreakPromptOpen] = useState<boolean>(false);

  const tourListenerRef = useRef<(() => void) | null>(null);

  const openStreakPrompt = useCallback(() => {
    const today = getLocalCalendarDate();
    const lastClaimed = typeof window !== 'undefined'
      ? (localStorage.getItem(STREAK_CLAIMED_KEY) || localStorage.getItem(LEGACY_STREAK_KEY))
      : null;

    if (lastClaimed === today || isStreakLitToday()) {
      return;
    }

    // La racha se gana con 5 minutos reales de práctica, no con un solo ejercicio
    if (!hasPracticedForStreak()) return;

    if (isTourActive() || isTourPendingOrActive('academia')) {
      if (tourListenerRef.current) return;
      const handleTourEnd = () => {
        window.removeEventListener('laclave_tour_section_completed', handleTourEnd);
        tourListenerRef.current = null;
        setTimeout(() => {
          const currentClaimed = localStorage.getItem(STREAK_CLAIMED_KEY) || localStorage.getItem(LEGACY_STREAK_KEY);
          if (currentClaimed !== today && !isStreakLitToday() && !isTourActive()) {
            setStreakPromptOpen(true);
          }
        }, 1000);
      };
      tourListenerRef.current = handleTourEnd;
      window.addEventListener('laclave_tour_section_completed', handleTourEnd);
      return;
    }
    setStreakPromptOpen(true);
  }, []);

  // El Afinador y sus herramientas suman minutos aquí: el karaoke y las lecciones ya suman los suyos
  const countTunerSecondRef = useRef<() => void>(() => {});
  useEffect(() => {
    countTunerSecondRef.current = () => {
      if (activeTab === 'afinador' && isPracticingNow()) handleUpdatePracticeTime(1);
    };
  });

  useEffect(() => {
    const timer = setInterval(() => {
      countTunerSecondRef.current();
      if (tickPracticeSecond() && !isStreakLitToday()) {
        addToast({
          type: 'quest',
          title: '¡5 minutos de práctica!',
          description: 'Ya puedes encender tu racha de hoy.',
        });
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [addToast]);

  useEffect(() => {
    const unsubscribe = subscribeStreakEligibleAction(openStreakPrompt);
    return () => {
      unsubscribe();
      if (tourListenerRef.current) {
        window.removeEventListener('laclave_tour_section_completed', tourListenerRef.current);
        tourListenerRef.current = null;
      }
    };
  }, [openStreakPrompt]);

  const handleStreakIgniteComplete = (newStreak: number) => {
    const today = getLocalCalendarDate();
    try {
      localStorage.setItem(STREAK_CLAIMED_KEY, today);
      localStorage.setItem(LEGACY_STREAK_KEY, today);
    } catch {}
    setUserStats((prev) => ({
      ...prev,
      streak: newStreak,
      streakFreezes: getStoredStreakFreezes(),
    }));
  };

  // Compose Lives State & Recharge Engine
  const {
    handleLoseLife,
    handleGainLife,
    handleBuyLife,
    handleBuyStreakFreeze,
    handleUseCourtesySong,
  } = useLivesState({
    userStats,
    setUserStats,
    addToast,
  });

  // Compose Units Progression Engine
  const {
    units,
    hydrateUnits,
    unlockedUnitAnimationId,
    setUnlockedUnitAnimationId,
    justUnlockedNodeId,
    setJustUnlockedNodeId,
    handleCompleteNode,
    handleContinueToUnit2,
    handleContinueToUnit3,
    handleContinueToUnit4,
  } = useUnitProgression({
    userStatsRef,
    setUserStats,
    addToast,
    isOnline,
    onOpenUnit1Celebration,
    onOpenUnit2Celebration,
    onOpenUnit3Celebration,
    onOpenUnit4Celebration,
    onSetActiveTab,
  });

  const handleUpdateNotesTuned = (countToAdd: number) => {
    try {
      const cur = parseInt(localStorage.getItem('laclave_notes_tuned_total') || '0', 10);
      localStorage.setItem('laclave_notes_tuned_total', String(cur + countToAdd));
    } catch {}

    setUserStats((prev) => ({
      ...prev,
      badges: evaluateBadges(prev),
    }));

    emitQuestEvent('NOTE_TUNED', countToAdd);
  };

  const practiceSecondsBufferRef = useRef<number>(0);

  const handleUpdatePracticeTime = (secondsToAdd: number) => {
    practiceSecondsBufferRef.current += secondsToAdd;
    if (practiceSecondsBufferRef.current < 60) return;

    const minsToAdd = Math.floor(practiceSecondsBufferRef.current / 60);
    practiceSecondsBufferRef.current = practiceSecondsBufferRef.current % 60;
    if (minsToAdd <= 0) return;

    recordDayPracticeMinutes(minsToAdd);

    setUserStats((prev) => {
      const today = getTodayStr();
      const isToday = prev.lastPracticeDate === today;
      const currentTodayMins = isToday ? (prev.todayPracticeMinutes || 0) : 0;
      const newTodayMins = currentTodayMins + minsToAdd;
      const updatedTotalMins = (prev.practiceMinutes || 0) + minsToAdd;

      const updatedStats: UserStats = {
        ...prev,
        practiceMinutes: updatedTotalMins,
        todayPracticeMinutes: newTodayMins,
        lastPracticeDate: today,
      };
      return {
        ...updatedStats,
        badges: evaluateBadges(updatedStats),
      };
    });

    emitQuestEvent('PRACTICE_MINUTES', minsToAdd);
  };

  const grantXpPure = useCallback(
    (xpAmount: number) => {
      const current = userStatsRef.current;
      const predictedXP = current.xp + xpAmount;
      const predictedLvl = calculateLevelFromXP(getLifetimeXp({ ...current, xp: predictedXP }));
      recordDailyXpGain(xpAmount, predictedXP);

      if (predictedLvl.level > current.level) {
        addToast({
          type: 'level',
          title: `¡NIVEL ALCANZADO!`,
          description: `¡Subiste al Nivel ${predictedLvl.level}: ${predictedLvl.levelTitle}!`,
          levelNumber: predictedLvl.level,
        });
      }

      const applyXp = (prev: UserStats): UserStats => {
        const newXP = prev.xp + xpAmount;
        const lvl = calculateLevelFromXP(getLifetimeXp({ ...prev, xp: newXP }));
        const updated: UserStats = {
          ...prev,
          xp: newXP,
          level: lvl.level,
          maxXP: lvl.maxXP,
          levelTitle: lvl.levelTitle,
        };
        return {
          ...updated,
          badges: evaluateBadges(updated),
        };
      };

      userStatsRef.current = applyXp(current);
      setUserStats(applyXp);
    },
    [addToast]
  );

  const handleClaimReward = (questId: string) => {
    const quest = dailyQuestsState.quests.find((q) => q.id === questId);
    if (!quest || quest.claimed || !quest.completed) return;

    grantXpPure(quest.xpReward);

    audioService.playClickSound();
    audioService.playXpGainSound();
    addToast({
      type: 'xp',
      title: '¡Recompensa Reclamada!',
      description: `Has obtenido +${quest.xpReward} XP por "${quest.title}"`,
      xpReward: quest.xpReward,
    });

    const nextQuestsState: DailyQuestsState = {
      ...dailyQuestsStateRef.current,
      quests: dailyQuestsStateRef.current.quests.map((q) =>
        q.id === questId ? { ...q, claimed: true } : q
      ),
    };
    dailyQuestsStateRef.current = nextQuestsState;
    saveDailyQuestsState(nextQuestsState);
    setDailyQuestsState(nextQuestsState);
  };

  const handleClaimBonusChest = () => {
    if (dailyQuestsState.bonusChestClaimed) return;
    const allCompleted = dailyQuestsState.quests.every((q) => q.completed);
    if (!allCompleted) return;

    const reward = dailyQuestsState.bonusChestReward || BONUS_CHEST_REWARD;
    grantXpPure(reward);

    audioService.play3StarFanfare();
    addToast({
      type: 'xp',
      title: '¡Cofre Diario Reclamado!',
      description: `¡Has completado todas las misiones de hoy! (+${reward} XP)`,
      xpReward: reward,
    });

    const nextQuestsState: DailyQuestsState = {
      ...dailyQuestsStateRef.current,
      bonusChestClaimed: true,
    };
    dailyQuestsStateRef.current = nextQuestsState;
    saveDailyQuestsState(nextQuestsState);
    setDailyQuestsState(nextQuestsState);
  };

  const handleUpdateStats = useCallback((updated: Partial<UserStats>) => {
    const current = userStatsRef.current;
    if (typeof updated.xp === 'number') {
      const diff = updated.xp - (current.xp || 0);
      if (diff > 0) {
        recordDailyXpGain(diff, updated.xp);
      } else {
        recordDailyXpSnapshot(updated.xp);
      }
      const lvl = calculateLevelFromXP(getLifetimeXp({ ...current, ...updated }));
      if (lvl.level > current.level) {
        addToast({
          type: 'level',
          title: `¡NIVEL ALCANZADO!`,
          description: `¡Subiste al Nivel ${lvl.level}: ${lvl.levelTitle}!`,
          levelNumber: lvl.level,
        });
      }
    }

    const applyStatsUpdate = (prev: UserStats): UserStats => {
      const merged: UserStats = { ...prev, ...updated };
      if (typeof updated.xp === 'number') {
        const lvl = calculateLevelFromXP(getLifetimeXp(merged));
        merged.level = lvl.level;
        merged.levelTitle = lvl.levelTitle;
        merged.maxXP = lvl.maxXP;
      }
      return {
        ...merged,
        badges: evaluateBadges(merged),
      };
    };

    userStatsRef.current = applyStatsUpdate(current);
    setUserStats(applyStatsUpdate);
  }, [addToast]);

  const hydrateDailyQuests = useCallback((rawSaved: string | null) => {
    const parsed = parseDailyQuestsState(rawSaved);
    const today = getTodayStr();
    const nextState: DailyQuestsState = parsed || {
      date: today,
      quests: generateDailyQuests(today),
      bonusChestClaimed: false,
      bonusChestReward: BONUS_CHEST_REWARD,
    };
    saveDailyQuestsState(nextState);
    setDailyQuestsState(nextState);
  }, []);

  const resetLocalAccountProgress = useCallback(
    (accountName?: string) => {
      const today = getTodayStr();
      const freshStats: UserStats = {
        ...INITIAL_USER_STATS,
        ...(accountName ? { name: accountName } : {}),
        todayPracticeMinutes: 0,
        lastPracticeDate: today,
        dailyGoalMinutes: 15,
        streakFreezes: 0,
      };
      setStoredStreakFreezes(0);
      setUserStats({
        ...freshStats,
        badges: evaluateBadges(freshStats),
      });
      hydrateUnits(null);
      hydrateDailyQuests(null);
      setSeenProgressCount(0);
    },
    [hydrateDailyQuests, hydrateUnits]
  );

  return {
    userStats,
    setUserStats,
    handleUpdateStats,
    quests,
    units,
    hydrateUnits,
    hydrateDailyQuests,
    resetLocalAccountProgress,
    toasts,
    addToast,
    removeToast,
    progressBadgeCount,
    unlockedUnitAnimationId,
    setUnlockedUnitAnimationId,
    justUnlockedNodeId,
    setJustUnlockedNodeId,
    streakPromptOpen,
    setStreakPromptOpen,
    handleStreakIgniteComplete,
    handleCompleteNode,
    handleContinueToUnit2,
    handleContinueToUnit3,
    handleContinueToUnit4,
    handleUpdateNotesTuned,
    handleUpdatePracticeTime,
    handleClaimReward,
    bonusChestClaimed,
    bonusChestReward,
    handleClaimBonusChest,
    handleLoseLife,
    handleGainLife,
    handleBuyLife,
    handleBuyStreakFreeze,
    handleUseCourtesySong,
  };
}
