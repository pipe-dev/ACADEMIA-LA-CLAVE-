import { useEffect, useRef, Dispatch, SetStateAction } from 'react';
import { UserStats } from '../../types';
import { audioService } from '../../utils/audioService';
import {
  calculatePassiveRecharge,
  getTimeToNextLife,
  applyLifeDeduction,
  applyLifeAward,
  applyLifePurchase,
  MAX_LIVES,
} from '../../utils/livesEngine';
import {
  STREAK_FREEZE_PRICE,
  MAX_STREAK_FREEZES,
  getStoredStreakFreezes,
  setStoredStreakFreezes,
} from '../../utils/streakPrompt';
import { ToastItem } from '../ToastNotification';

interface UseLivesStateParams {
  userStats: UserStats;
  setUserStats: Dispatch<SetStateAction<UserStats>>;
  addToast: (toast: Omit<ToastItem, 'id'>) => void;
}

export function useLivesState({
  userStats,
  setUserStats,
  addToast,
}: UseLivesStateParams) {
  const statsRef = useRef<UserStats>(userStats);
  useEffect(() => {
    statsRef.current = userStats;
  }, [userStats]);

  // Passive life recharge: targeted timeout + tab visibility listener (0% idle CPU)
  useEffect(() => {
    if ((userStats.lives ?? MAX_LIVES) >= MAX_LIVES) return;

    const checkAndRecharge = () => {
      const current = statsRef.current;
      if ((current.lives ?? MAX_LIVES) >= MAX_LIVES) return;
      const recharged = calculatePassiveRecharge(current);
      const gained = (recharged.lives ?? 0) - (current.lives ?? 0);
      if (gained <= 0 && recharged !== current) {
        // Marca de recarga ausente o en el futuro: ya corregida, solo falta guardarla
        statsRef.current = recharged;
        setUserStats((prev) => calculatePassiveRecharge(prev));
      }
      if (gained > 0) {
        statsRef.current = recharged;
        setUserStats((prev) =>
          (prev.lives ?? MAX_LIVES) >= MAX_LIVES ? prev : calculatePassiveRecharge(prev)
        );
        audioService.playHeartGainedSound();
        addToast({
          type: 'heart',
          title: gained > 1 ? '¡Vidas regeneradas!' : '¡Vida regenerada!',
          description: `Recuperaste ${gained} ${gained > 1 ? 'vidas' : 'vida'} de forma pasiva (${recharged.lives}/${MAX_LIVES})`,
        });
      }
    };

    checkAndRecharge();

    const { remainingMs } = getTimeToNextLife(statsRef.current);
    const delay = Math.max(500, remainingMs + 100);
    const timer = setTimeout(checkAndRecharge, delay);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkAndRecharge();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [userStats.lives, userStats.lastLifeLostAt, setUserStats, addToast]);

  const handleLoseLife = (_source: 'academia' | 'tuner' | 'karaoke') => {
    const current = statsRef.current;
    if ((current.lives ?? MAX_LIVES) <= 0) return;

    const expected = applyLifeDeduction(current);
    statsRef.current = expected;
    setUserStats((prev) =>
      (prev.lives ?? MAX_LIVES) <= 0 ? prev : applyLifeDeduction(prev)
    );

    audioService.playHeartLostSound();
    addToast({
      type: 'warning',
      title: 'Perdiste 1 vida',
      description: expected.lives > 0
        ? `${expected.lives === 1 ? 'Te queda' : 'Te quedan'} ${expected.lives} de ${MAX_LIVES} vidas`
        : '¡Te has quedado sin vidas! Entrena o recarga en la tienda para continuar',
    });
  };

  const handleGainLife = (amount: number = 1) => {
    const current = statsRef.current;
    if ((current.lives ?? MAX_LIVES) >= MAX_LIVES) return;

    const expected = applyLifeAward(current, amount);
    statsRef.current = expected;
    setUserStats((prev) => {
      const currentLives = prev.lives ?? MAX_LIVES;
      if (currentLives >= MAX_LIVES) return prev;
      return applyLifeAward(prev, amount);
    });

    if (expected.lives > 0) {
      audioService.playHeartGainedSound();
      addToast({
        type: 'heart',
        title: '¡Vida recuperada!',
        description: `Ahora tienes ${expected.lives} de ${MAX_LIVES} vidas`,
      });
    }
  };

  const handleBuyLife = () => {
    const res = applyLifePurchase(statsRef.current);
    if (!res.success) {
      addToast({
        type: 'warning',
        title: 'Compra no completada',
        description: res.error || 'No se pudo comprar la vida',
      });
      return;
    }

    statsRef.current = res.updatedStats;
    setUserStats((prev) => {
      const nextRes = applyLifePurchase(prev);
      return nextRes.success ? nextRes.updatedStats : prev;
    });

    audioService.playHeartGainedSound();
    addToast({
      type: 'heart',
      title: '¡Vida adquirida!',
      description: `Has recuperado 1 vida por ${res.cost} XP`,
    });
  };

  const handleBuyStreakFreeze = () => {
    const currentFreezes = Math.min(
      MAX_STREAK_FREEZES,
      Math.max(userStats.streakFreezes ?? 0, getStoredStreakFreezes())
    );
    if (currentFreezes >= MAX_STREAK_FREEZES) {
      addToast({
        type: 'warning',
        title: 'Límite alcanzado',
        description: `Ya tienes el máximo de ${MAX_STREAK_FREEZES} protectores de racha activos`,
      });
      return;
    }

    if ((userStats.xp || 0) < STREAK_FREEZE_PRICE) {
      addToast({
        type: 'warning',
        title: 'XP insuficiente',
        description: `Necesitas ${STREAK_FREEZE_PRICE} XP para adquirir un Protector de Racha`,
      });
      return;
    }

    const nextFreezes = currentFreezes + 1;
    setStoredStreakFreezes(nextFreezes);

    setUserStats((prev) => {
      const prevFreezes = Math.min(MAX_STREAK_FREEZES, prev.streakFreezes ?? currentFreezes);
      if (prevFreezes >= MAX_STREAK_FREEZES || (prev.xp || 0) < STREAK_FREEZE_PRICE) {
        return prev;
      }
      const updatedStats: UserStats = {
        ...prev,
        xp: prev.xp - STREAK_FREEZE_PRICE,
        xpSpent: (prev.xpSpent ?? 0) + STREAK_FREEZE_PRICE,
        streakFreezes: Math.min(MAX_STREAK_FREEZES, prevFreezes + 1),
      };
      try {
        localStorage.setItem('laclave_user_stats_v6', JSON.stringify(updatedStats));
      } catch {}
      return updatedStats;
    });

    audioService.playXpGainSound();
    addToast({
      type: 'xp',
      title: '¡Protector de Racha activado!',
      description: `Tu racha quedará protegida si faltas un día (${nextFreezes}/${MAX_STREAK_FREEZES} activos)`,
    });
  };

  const handleUseCourtesySong = () => {
    setUserStats((prev) => ({
      ...prev,
      hasUsedCourtesySong: true,
    }));
  };

  return {
    handleLoseLife,
    handleGainLife,
    handleBuyLife,
    handleBuyStreakFreeze,
    handleUseCourtesySong,
  };
}
