import { useState, useEffect, useRef, useCallback, Dispatch, SetStateAction, MutableRefObject } from 'react';
import { Unit, UserStats, CompletedLessonEntry, TabType } from '../../types';
import { INITIAL_UNITS } from '../../data/academyData';
import { evaluateBadges } from '../../utils/badgeHelper';
import { calculateLevelFromXP, getLifetimeXp } from '../../utils/levelHelper';
import { emitStreakEligibleAction, getTodayStr } from '../../utils/streakPrompt';
import { queueOfflineAction } from '../../utils/offlineSync';
import { recordDailyXpGain } from '../../utils/xpEvolutionHelper';
import { emitQuestEvent } from '../../utils/dailyQuestsEngine';
import { recordDayPracticeMinutes } from '../../utils/calendarWeekHelper';
import { ToastItem } from '../ToastNotification';

const LESSON_PRACTICE_MINUTES = 5;

function mergeUnitsFromSaved(rawSaved: string | null): Unit[] {
  if (rawSaved) {
    try {
      const parsed: Unit[] = JSON.parse(rawSaved);
      const savedStatus = new Map<string, Unit['nodes'][number]['status']>();
      parsed.forEach((u) => u.nodes?.forEach((n) => savedStatus.set(n.id, n.status)));

      const merged: Unit[] = INITIAL_UNITS.map((u) => ({
        ...u,
        nodes: u.nodes.map((n) => {
          const status = savedStatus.get(n.id);
          return status ? { ...n, status } : { ...n };
        }),
      }));

      // Self-healing check: If u1-node12.5 is completed, ensure Unit 2 node 1 (u2-node13) is unlocked!
      const u1Exam = merged[0]?.nodes?.find((n) => n.id === 'u1-node12.5');
      if (u1Exam && u1Exam.status === 'completed' && merged[1]?.nodes[0]?.status === 'locked') {
        merged[1].nodes[0].status = 'current';
      }
      return merged;
    } catch {}
  }
  return INITIAL_UNITS.map((u) => ({
    ...u,
    nodes: u.nodes.map((n) => ({ ...n })),
  }));
}

interface UseUnitProgressionParams {
  userStatsRef: MutableRefObject<UserStats>;
  setUserStats: Dispatch<SetStateAction<UserStats>>;
  addToast: (toast: Omit<ToastItem, 'id'>) => void;
  isOnline: boolean;
  onOpenUnit1Celebration: () => void;
  onOpenUnit2Celebration: () => void;
  onOpenUnit3Celebration: () => void;
  onOpenUnit4Celebration: () => void;
  onSetActiveTab: (tab: TabType) => void;
}

export function useUnitProgression({
  userStatsRef,
  setUserStats,
  addToast,
  isOnline,
  onOpenUnit1Celebration,
  onOpenUnit2Celebration,
  onOpenUnit3Celebration,
  onOpenUnit4Celebration,
  onSetActiveTab,
}: UseUnitProgressionParams) {
  // Load persisted units. Content (titles, instructions, etc.) always comes from
  // INITIAL_UNITS so source edits propagate; only the user's progress (node status)
  // is restored from localStorage.
  const [units, setUnits] = useState<Unit[]>(() => {
    return mergeUnitsFromSaved(typeof window !== 'undefined' ? localStorage.getItem('laclave_units_v8') : null);
  });

  const [unlockedUnitAnimationId, setUnlockedUnitAnimationId] = useState<number | null>(null);
  const [justUnlockedNodeId, setJustUnlockedNodeId] = useState<string | null>(null);
  const unitsRef = useRef<Unit[]>(units);
  const graduatedBonusAwardedRef = useRef<Set<number>>(new Set());

  const hydrateUnits = useCallback((rawSaved: string | null) => {
    const merged = mergeUnitsFromSaved(rawSaved);
    if (!rawSaved) {
      graduatedBonusAwardedRef.current.clear();
    }
    unitsRef.current = merged;
    setUnits(merged);
    try {
      localStorage.setItem('laclave_units_v8', JSON.stringify(merged));
    } catch {}
  }, []);

  useEffect(() => {
    unitsRef.current = units;
    localStorage.setItem('laclave_units_v8', JSON.stringify(units));
  }, [units]);

  const awardUnitGraduationBonus = () => {
    const current = userStatsRef.current;
    const bonusNewXP = current.xp + 100;
    recordDailyXpGain(100, bonusNewXP);

    const buildGradStats = (prev: UserStats): UserStats => {
      const newXP = prev.xp + 100;
      const lvl = calculateLevelFromXP(getLifetimeXp({ ...prev, xp: newXP }));
      const today = getTodayStr();
      const isToday = prev.lastPracticeDate === today;
      return {
        ...prev,
        xp: newXP,
        level: lvl.level,
        maxXP: lvl.maxXP,
        levelTitle: lvl.levelTitle,
        lessonsCompleted: (prev.lessonsCompleted || 0) + 1,
        practiceMinutes: (prev.practiceMinutes || 0) + 10,
        todayPracticeMinutes: (isToday ? (prev.todayPracticeMinutes || 0) : 0) + 10,
        lastPracticeDate: today,
      };
    };

    userStatsRef.current = buildGradStats(current);
    setUserStats(buildGradStats);
  };

  // Complete a lesson node
  const handleCompleteNode = (nodeId: string, xpReward: number) => {
    emitStreakEligibleAction();
    const targetNode = units.flatMap((u) => u.nodes).find((n) => n.id === nodeId);
    const targetUnit = units.find((u) => u.nodes.some((n) => n.id === nodeId));

    const isLastNodeOfUnit1 = nodeId === 'u1-node12.5' || 
                              (targetUnit?.id === 1 && (targetNode?.type === 'exam' || Boolean(targetNode?.title?.toLowerCase().includes('evaluaci')))) ||
                              (targetUnit?.id === 1 && targetUnit.nodes[targetUnit.nodes.length - 1]?.id === nodeId);
    const isLastNodeOfUnit2 = nodeId === 'u2-node20.5' || 
                              (targetUnit?.id === 2 && (targetNode?.type === 'exam' || Boolean(targetNode?.title?.toLowerCase().includes('evaluaci')))) ||
                              (targetUnit?.id === 2 && targetUnit.nodes[targetUnit.nodes.length - 1]?.id === nodeId);
    const isLastNodeOfUnit3 = nodeId === 'u3-node28.5' || 
                              (targetUnit?.id === 3 && (targetNode?.type === 'exam' || Boolean(targetNode?.title?.toLowerCase().includes('evaluaci')))) ||
                              (targetUnit?.id === 3 && targetUnit.nodes[targetUnit.nodes.length - 1]?.id === nodeId);

    const isUnit4ExamNode =
      nodeId === 'u4-node33.5' ||
      (targetUnit?.id === 4 && (targetNode?.type === 'exam' || Boolean(targetNode?.title?.toLowerCase().includes('evaluaci'))));

    // Repasar un examen ya aprobado no relanza la celebración de la unidad (la siguiente ya está desbloqueada)
    const isFirstCompletion = targetNode?.status !== 'completed';
    if (isFirstCompletion && isLastNodeOfUnit1) {
      setUnlockedUnitAnimationId(null);
      onOpenUnit1Celebration();
    } else if (isFirstCompletion && isLastNodeOfUnit2) {
      setUnlockedUnitAnimationId(null);
      onOpenUnit2Celebration();
    } else if (isFirstCompletion && isLastNodeOfUnit3) {
      setUnlockedUnitAnimationId(null);
      onOpenUnit3Celebration();
    } else if (isUnit4ExamNode) {
      // También en repasos: es la única puerta de vuelta al juego y a sus insignias de récord
      onOpenUnit4Celebration();
    }

    if (targetNode?.status === 'completed') {
      emitQuestEvent('ACADEMY_LESSON_DONE', 1);
      return;
    }

    if (isUnit4ExamNode) {
      try {
        localStorage.setItem('laclave_unit4_celebrated', 'true');
      } catch {}
    }

    const newLessonEntry: CompletedLessonEntry = {
      id: `${nodeId}-${Date.now()}`,
      title: targetNode ? targetNode.title : 'Lección Práctica',
      unitTitle: targetUnit ? targetUnit.title : 'Academia',
      completedAt: `Hoy, ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
      score: 100,
      xpEarned: xpReward,
    };

    let newlyUnlockedNodeId: string | null = null;
    const completedUnit = units.find((u) => u.nodes.some((n) => n.id === nodeId));
    if (completedUnit) {
      const completedNodeIdx = completedUnit.nodes.findIndex((n) => n.id === nodeId);
      if (completedNodeIdx !== -1 && completedNodeIdx + 1 < completedUnit.nodes.length) {
        newlyUnlockedNodeId = completedUnit.nodes[completedNodeIdx + 1].id;
      }
    }

    if (newlyUnlockedNodeId && !isLastNodeOfUnit1 && !isLastNodeOfUnit2) {
      setJustUnlockedNodeId(null);
      setTimeout(() => {
        setJustUnlockedNodeId(newlyUnlockedNodeId);
      }, 150);
    }

    const applyCompletion = (prevUnits: Unit[]): Unit[] => {
      const completedUnitIdx = prevUnits.findIndex((u) => u.nodes.some((n) => n.id === nodeId));
      const completedNodeIdx = completedUnitIdx !== -1 
        ? prevUnits[completedUnitIdx].nodes.findIndex((n) => n.id === nodeId)
        : -1;
      
      const isLastNodeOfUnit = completedUnitIdx !== -1 && completedNodeIdx === prevUnits[completedUnitIdx].nodes.length - 1;

      return prevUnits.map((u, uIdx) => ({
        ...u,
        nodes: u.nodes.map((n, nIdx) => {
          if (n.id === nodeId) {
            return { ...n, status: 'completed' as const };
          }
          if (uIdx === completedUnitIdx && nIdx === completedNodeIdx + 1 && n.status === 'locked') {
            return { ...n, status: 'current' as const };
          }
          if (isLastNodeOfUnit && uIdx === completedUnitIdx + 1 && nIdx === 0 && n.status === 'locked') {
            return { ...n, status: 'current' as const };
          }
          return n;
        }),
      }));
    };
    // Las insignias de unidad se evalúan leyendo esta clave: guardarla antes o la insignia llega una lección tarde
    try {
      localStorage.setItem('laclave_units_v8', JSON.stringify(applyCompletion(unitsRef.current)));
    } catch {}
    setUnits(applyCompletion);

    const buildCompletedStats = (
      prev: UserStats,
      vocalClassification: string | null,
      vocalRangeData: UserStats['vocalRangeData'] | null
    ): { nextStats: UserStats; lvl: ReturnType<typeof calculateLevelFromXP>; newlyUnlocked: ReturnType<typeof evaluateBadges> } => {
      const newXP = prev.xp + xpReward;
      const lvl = calculateLevelFromXP(getLifetimeXp({ ...prev, xp: newXP }));
      const today = getTodayStr();
      const isToday = prev.lastPracticeDate === today;
      const updatedCount = (prev.lessonsCompleted || 0) + 1;
      const updatedMins = (prev.practiceMinutes || 0) + LESSON_PRACTICE_MINUTES;
      const updatedTodayMins = (isToday ? (prev.todayPracticeMinutes || 0) : 0) + LESSON_PRACTICE_MINUTES;
      const prevRecent = prev.recentLessons || [];
      const updatedRecent = [newLessonEntry, ...prevRecent.filter((r) => r.id !== newLessonEntry.id)].slice(0, 5);

      const updatedStats: UserStats = {
        ...prev,
        xp: newXP,
        level: lvl.level,
        maxXP: lvl.maxXP,
        levelTitle: lvl.levelTitle,
        lessonsCompleted: updatedCount,
        practiceMinutes: updatedMins,
        todayPracticeMinutes: updatedTodayMins,
        lastPracticeDate: today,
        recentLessons: updatedRecent,
        ...(vocalClassification ? { vocalRange: vocalClassification } : {}),
        ...(vocalRangeData ? { vocalRangeData } : {}),
      };

      const newBadges = evaluateBadges(updatedStats);
      const newlyUnlocked = newBadges.filter(
        (b) => b.unlocked && !(prev.badges || []).find((pb) => pb.id === b.id && pb.unlocked)
      );

      return {
        nextStats: {
          ...updatedStats,
          badges: newBadges,
        },
        lvl,
        newlyUnlocked,
      };
    };

    let savedVocalClassification: string | null = null;
    let savedVocalRangeData: UserStats['vocalRangeData'] | null = null;
    try {
      savedVocalClassification = localStorage.getItem('laclave_vocal_range_classification');
      const savedRange = localStorage.getItem('laclave_vocal_range_saved');
      if (savedRange) savedVocalRangeData = JSON.parse(savedRange);
    } catch {}

    const prevSnapshot = userStatsRef.current;
    const predicted = buildCompletedStats(prevSnapshot, savedVocalClassification, savedVocalRangeData);
    userStatsRef.current = predicted.nextStats;

    recordDailyXpGain(xpReward, predicted.nextStats.xp);
    // Los mismos minutos que suma la lección al total cuentan para el historial semanal y la misión de práctica
    recordDayPracticeMinutes(LESSON_PRACTICE_MINUTES);
    emitQuestEvent('PRACTICE_MINUTES', LESSON_PRACTICE_MINUTES);
    if (predicted.lvl.level > prevSnapshot.level) {
      addToast({
        type: 'level',
        title: `¡NIVEL ALCANZADO!`,
        description: `¡Subiste al Nivel ${predicted.lvl.level}: ${predicted.lvl.levelTitle}!`,
        levelNumber: predicted.lvl.level,
      });
    }
    predicted.newlyUnlocked.forEach((b) => {
      addToast({
        type: 'badge',
        title: '¡Insignia Desbloqueada!',
        description: b.title,
        badgeName: b.title,
      });
    });

    setUserStats((prev) => buildCompletedStats(prev, savedVocalClassification, savedVocalRangeData).nextStats);

    if (!isOnline) {
      queueOfflineAction({
        type: 'LESSON_COMPLETE',
        payload: { nodeId, xpEarned: xpReward, appliedLocally: true },
      });
    }

    emitQuestEvent('ACADEMY_LESSON_DONE', 1);
  };

  const graduateToUnit = (fromUnitId: number, toUnitId: number) => {
    try {
      localStorage.setItem(`laclave_unit${fromUnitId}_celebrated`, 'true');
    } catch {}
    const currentUnits = unitsRef.current;
    const prevUnit = currentUnits.find((u) => u.id === fromUnitId);
    const nextUnit = currentUnits.find((u) => u.id === toUnitId);
    const alreadyGraduated =
      graduatedBonusAwardedRef.current.has(fromUnitId) ||
      Boolean(prevUnit?.nodes.every((n) => n.status === 'completed')) ||
      Boolean(nextUnit?.nodes.some((n) => n.status !== 'locked'));

    setUnits((prevUnits) => {
      const updated = prevUnits.map((u) => {
        if (u.id === fromUnitId) {
          return {
            ...u,
            nodes: u.nodes.map((n) => ({ ...n, status: 'completed' as const })),
          };
        }
        if (u.id === toUnitId) {
          const hasCompletedInNext = u.nodes.some((n) => n.status === 'completed');
          const hasCurrentInNext = u.nodes.some((n) => n.status === 'current');

          return {
            ...u,
            nodes: u.nodes.map((n, idx) => {
              if (n.status === 'completed') return n;
              if (idx === 0 && !hasCompletedInNext && !hasCurrentInNext) {
                return { ...n, status: 'current' as const };
              }
              return n;
            }),
          };
        }
        return u;
      });
      try {
        localStorage.setItem('laclave_units_v8', JSON.stringify(updated));
      } catch {}
      return updated;
    });

    if (!alreadyGraduated) {
      graduatedBonusAwardedRef.current.add(fromUnitId);
      awardUnitGraduationBonus();
    }

    onSetActiveTab('academia');
    setUnlockedUnitAnimationId(null);
    setTimeout(() => {
      setUnlockedUnitAnimationId(toUnitId);
    }, 60);
  };

  const handleContinueToUnit2 = () => graduateToUnit(1, 2);
  const handleContinueToUnit3 = () => graduateToUnit(2, 3);
  const handleContinueToUnit4 = () => graduateToUnit(3, 4);

  return {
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
  };
}
