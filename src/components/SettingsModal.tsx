'use client';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { audioService } from '../utils/audioService';
import { markVocalRangeCheckCompleted } from '../utils/vocalRangeHelper';
import { formatDays } from '../utils/streakPrompt';
import { X, Sliders, Check } from 'lucide-react';
import {
  cacheAllContentLocally,
  getOfflineQueue,
  isContentCachedLocally,
  syncPendingOfflineProgress,
} from '../utils/offlineSync';
import {
  enableScreenWakeLock,
  disableScreenWakeLock,
  sendPracticeReminderNotification,
  triggerHapticFeedback,
  shareUserAchievement,
  isScreenWakeLockActive,
  isScreenWakeLockWanted,
  setScreenWakeLockWanted,
} from '../utils/pwaFeatures';
import { logger, LogEntry } from '../utils/logger';
import {
  clearAccountProgressStorage,
  clearSessionClientCache,
  flushProgressBeforeLogout,
  resumeAccountSync,
} from '../utils/accountStorage';
import { toast } from '../hooks/use-toast';
import { SettingsModalProps, SavedVocalRangeData } from './settings/settingsTypes';
import { SettingsProfileForm } from './settings/SettingsProfileForm';
import { SettingsOfflineCard } from './settings/SettingsOfflineCard';
import { SettingsTogglesList } from './settings/SettingsTogglesList';
import { SettingsDiagnosticLogs } from './settings/SettingsDiagnosticLogs';
import { getAppBuildInfo } from '../config/version';

export type { SettingsModalProps };

const VOCAL_PRESETS: Record<string, SavedVocalRangeData> = {
  Bajo: { classification: 'Bajo', gender: 'masculino', noteMin: 'Mi2', noteMax: 'Mi4', minHz: 82.41, maxHz: 329.63 },
  Barítono: { classification: 'Barítono', gender: 'masculino', noteMin: 'La2', noteMax: 'Sol4', minHz: 110.0, maxHz: 392.0 },
  Tenor: { classification: 'Tenor', gender: 'masculino', noteMin: 'Do3', noteMax: 'La4', minHz: 130.81, maxHz: 440.0 },
  Contralto: { classification: 'Contralto', gender: 'femenino', noteMin: 'Fa3', noteMax: 'Fa5', minHz: 174.61, maxHz: 698.46 },
  Mezzosoprano: { classification: 'Mezzosoprano', gender: 'femenino', noteMin: 'La3', noteMax: 'La5', minHz: 220.0, maxHz: 880.0 },
  Soprano: { classification: 'Soprano', gender: 'femenino', noteMin: 'Do4', noteMax: 'Do6', minHz: 261.63, maxHz: 1046.5 },
};

// Versiones anteriores guardaban 'Alto'; el resto de la app usa 'Contralto'
const normalizeVocalRange = (range: string) => (range === 'Alto' ? 'Contralto' : range);

export const SettingsModal: React.FC<SettingsModalProps> = ({
  userStats,
  darkMode = false,
  zenMode = false,
  ambientSound = false,
  isOnline = true,
  onToggleDarkMode,
  onToggleZenMode,
  onToggleAmbientSound,
  onStartTour,
  onInstallApp,
  isInstalled = false,
  onClose,
  onUpdateStats,
  onStartSplash,
  sessionUser,
  onRefreshSession,
}) => {
  const [name, setName] = useState<string>(userStats.name);
  const [avatarUrl, setAvatarUrl] = useState<string>(userStats.avatarUrl || '');
  const [savedVocalRangeData, setSavedVocalRangeData] = useState<SavedVocalRangeData | null>(() => {
    if (userStats.vocalRangeData) return userStats.vocalRangeData;
    try {
      const saved = localStorage.getItem('laclave_vocal_range_saved');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const [vocalRange, setVocalRange] = useState<string>(() => {
    if (userStats.vocalRange) return normalizeVocalRange(userStats.vocalRange);
    if (userStats.vocalRangeData?.classification) return userStats.vocalRangeData.classification;
    try {
      const classif = localStorage.getItem('laclave_vocal_range_classification');
      if (classif) return normalizeVocalRange(classif);
      const saved = localStorage.getItem('laclave_vocal_range_saved');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.classification) return parsed.classification;
      }
    } catch {}
    // Sin calibrar: no suponer una voz, porque guardar el perfil la fijaría como si fuera la medida
    return '';
  });

  useEffect(() => {
    if (userStats.name) setName(userStats.name);
    if (userStats.avatarUrl) setAvatarUrl(userStats.avatarUrl);
    if (userStats.vocalRange) setVocalRange(normalizeVocalRange(userStats.vocalRange));
    if (userStats.vocalRangeData) setSavedVocalRangeData(userStats.vocalRangeData);
  }, [userStats.name, userStats.avatarUrl, userStats.vocalRange, userStats.vocalRangeData]);

  const [savedNotice, setSavedNotice] = useState<boolean>(false);
  const [offlineDownloading, setOfflineDownloading] = useState<boolean>(false);
  const [offlineDownloaded, setOfflineDownloaded] = useState<boolean>(() => isContentCachedLocally());
  const [queueCount, setQueueCount] = useState<number>(() => getOfflineQueue().length);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [wakeLockActive, setWakeLockActive] = useState<boolean>(isScreenWakeLockWanted);

  const [showLogs, setShowLogs] = useState<boolean>(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logsCopied, setLogsCopied] = useState<boolean>(false);
  const buildInfo = useMemo(() => getAppBuildInfo(), []);

  const hasMountedRef = useRef<boolean>(false);
  const modalTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const scheduleModalTimer = (fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      modalTimersRef.current = modalTimersRef.current.filter((t) => t !== id);
      fn();
    }, ms);
    modalTimersRef.current.push(id);
  };

  useEffect(() => {
    return () => {
      modalTimersRef.current.forEach(clearTimeout);
      modalTimersRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      const now = Date.now();
      // Prevents audio looping if remounted rapidly
      if (typeof window !== 'undefined') {
        const lastPlay = Number((window as any).__lastSettingsOpenSound || 0);
        if (now - lastPlay > 2000) {
          (window as any).__lastSettingsOpenSound = now;
          audioService.playOpenSound();
          logger.info('Settings', 'Ajustes abiertos por el usuario');
        }
      }
    }

    enableScreenWakeLock().then((active) => {
      setWakeLockActive(active || isScreenWakeLockActive());
    });

    return logger.subscribe((newLogs) => setLogs(newLogs));
  }, []);

  const handleCopyLogs = async () => {
    try {
      await navigator.clipboard.writeText(logger.exportLogsAsString());
      setLogsCopied(true);
      scheduleModalTimer(() => setLogsCopied(false), 2000);
    } catch {
      alert('No se pudo copiar automáticamente.');
    }
  };

  const handleToggleWakeLock = async () => {
    setScreenWakeLockWanted(!wakeLockActive);
    if (wakeLockActive) {
      await disableScreenWakeLock();
      setWakeLockActive(false);
    } else {
      const ok = await enableScreenWakeLock();
      if (ok) setWakeLockActive(true);
      else alert('Tu dispositivo no soporta o bloquea Screen WakeLock.');
    }
  };

  const handleTestNotification = async () => {
    const result = await sendPracticeReminderNotification(userStats.streak || 1);
    if (result === 'sent') {
      triggerHapticFeedback('success');
      return;
    }
    toast({
      title: 'No se pudo mostrar el aviso',
      description:
        result === 'denied'
          ? 'Activa el permiso de notificaciones de esta app en los ajustes de tu navegador.'
          : 'Este dispositivo o navegador no permite avisos desde la app.',
    });
  };

  const handleShareApp = async () => {
    triggerHapticFeedback('light');
    await shareUserAchievement(
      'Academia La Clave - Canto y Solfeo',
      `¡Estoy practicando canto y solfeo${userStats.streak > 0 ? ` con una racha de ${formatDays(userStats.streak)}` : ''} en La Clave!`
    );
  };

  const handlePrecacheOffline = () => {
    setOfflineDownloading(true);
    scheduleModalTimer(() => {
      cacheAllContentLocally();
      setOfflineDownloaded(true);
      setOfflineDownloading(false);
      audioService.playSoftDing();
    }, 600);
  };

  const handleManualSync = () => {
    setSyncing(true);
    scheduleModalTimer(() => {
      const { updatedStats, syncResult } = syncPendingOfflineProgress(userStats);
      if (
        syncResult &&
        (syncResult.totalXpAdded > 0 ||
          syncResult.streakAdded > 0 ||
          updatedStats.lessonsCompleted !== userStats.lessonsCompleted ||
          updatedStats.practiceMinutes !== userStats.practiceMinutes)
      ) {
        onUpdateStats(updatedStats);
      }
      setQueueCount(0);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('laclave_force_cloud_sync'));
      }
      setSyncing(false);
      audioService.playSoftDing();
    }, 600);
  };

  const handleClose = () => {
    audioService.playCloseSound();
    onClose();
  };

  const handleSave = () => {
    audioService.playClickSound();

    const trimmedName = name.trim() || userStats.name || 'Vocalista';
    const finalAvatar = avatarUrl || userStats.avatarUrl || '';
    const determinedGender: 'masculino' | 'femenino' =
      (vocalRange === 'Tenor' || vocalRange === 'Barítono' || vocalRange === 'Bajo') ? 'masculino' : 'femenino';

    const targetRangeData: SavedVocalRangeData = (savedVocalRangeData && savedVocalRangeData.classification === vocalRange)
      ? { ...savedVocalRangeData, gender: determinedGender }
      : (VOCAL_PRESETS[vocalRange] || { classification: vocalRange, gender: determinedGender });

    const updatedStats = {
      name: trimmedName,
      avatarUrl: finalAvatar,
      ...(vocalRange ? { vocalRange, vocalRangeData: targetRangeData } : {}),
    };

    onUpdateStats(updatedStats);

    // 1. Direct overwrite in all dedicated and composite localStorage keys
    try {
      localStorage.setItem('laclave_user_name', trimmedName);
      localStorage.setItem('laclave_user_avatar', finalAvatar);
      localStorage.setItem('laclave_profile_configured', 'true');
      if (vocalRange) {
        localStorage.setItem('laclave_voice_gender', determinedGender);
        localStorage.setItem('laclave_vocal_range_classification', vocalRange);
        localStorage.setItem('laclave_vocal_range_saved', JSON.stringify(targetRangeData));
        if (savedVocalRangeData?.classification !== vocalRange) markVocalRangeCheckCompleted();
      }

      const statsStr = localStorage.getItem('laclave_user_stats_v6');
      const parsed = statsStr ? JSON.parse(statsStr) : {};
      parsed.name = trimmedName;
      parsed.avatarUrl = finalAvatar;
      if (vocalRange) {
        parsed.vocalRange = vocalRange;
        parsed.vocalRangeData = targetRangeData;
      }
      parsed.isConfigured = true;
      localStorage.setItem('laclave_user_stats_v6', JSON.stringify(parsed));

      const cachedUser = localStorage.getItem('laclave_cached_session_user_v1');
      if (cachedUser) {
        const u = JSON.parse(cachedUser);
        u.name = trimmedName;
        localStorage.setItem('laclave_cached_session_user_v1', JSON.stringify(u));
      }
    } catch (e) {
      console.warn('Could not persist profile to localStorage', e);
    }

    // 2. Disparar un único push coordinado vía useCloudProgressSync / MutationQueue tras propagar estado
    if (typeof window !== 'undefined') {
      scheduleModalTimer(() => {
        window.dispatchEvent(new CustomEvent('laclave_force_cloud_sync'));
      }, 0);
    }

    setSavedNotice(true);
    scheduleModalTimer(() => {
      setSavedNotice(false);
      handleClose();
    }, 800);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-fadeIn overflow-y-auto cursor-pointer"
      onClick={handleClose}
    >
      <div
        className="bg-white dark:bg-[#102034] rounded-3xl p-5 sm:p-6 max-w-md sm:max-w-lg w-full space-y-5 shadow-2xl relative border border-slate-100 dark:border-[#1b2b3f] transition-colors max-h-[88vh] overflow-y-auto cursor-default"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={handleClose}
          className={`absolute top-3 right-3 w-11 h-11 flex items-center justify-center rounded-full shadow-xs cursor-pointer active:scale-90 transition-transform z-10 ${
            zenMode
              ? 'bg-[#26292f] border border-[#2e3138] text-rose-400'
              : 'bg-rose-50 dark:bg-rose-950/70 border border-rose-200 dark:border-rose-900/70 text-rose-500 dark:text-rose-400'
          }`}
          aria-label="Cerrar ajustes"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 pr-16">
          <div className="organic-shape w-12 h-12 bg-[#eff4ff] dark:bg-slate-800 text-[#4648d4] dark:text-[#c0c1ff] flex items-center justify-center shadow-xs shrink-0">
            <Sliders className="w-6 h-6" />
          </div>
          <div>
            <span className="text-[11px] font-extrabold text-[#4648d4] dark:text-[#c0c1ff] uppercase tracking-wider block">
              Ajustes de Cuenta
            </span>
            <h3 className="font-heading font-black text-xl text-[#0b1c30] dark:text-[#d3e4fe]">
              Configuración
            </h3>
          </div>
        </div>

        <div className="space-y-4">
          <SettingsProfileForm
            name={name}
            onNameChange={setName}
            vocalRange={vocalRange}
            onVocalRangeChange={setVocalRange}
            avatarUrl={avatarUrl}
            onAvatarChange={setAvatarUrl}
            sessionUser={sessionUser}
            onRefreshSession={onRefreshSession}
          />

          <SettingsOfflineCard
            isOnline={isOnline}
            offlineDownloading={offlineDownloading}
            offlineDownloaded={offlineDownloaded}
            queueCount={queueCount}
            syncing={syncing}
            onPrecache={handlePrecacheOffline}
            onSync={handleManualSync}
            onStartSplash={onStartSplash}
            onClose={handleClose}
          />

          <SettingsTogglesList
            ambientSound={ambientSound}
            onToggleAmbientSound={onToggleAmbientSound}
            zenMode={zenMode}
            onToggleZenMode={onToggleZenMode}
            darkMode={darkMode}
            onToggleDarkMode={onToggleDarkMode}
            onInstallApp={onInstallApp}
            isInstalled={isInstalled}
            wakeLockActive={wakeLockActive}
            onToggleWakeLock={handleToggleWakeLock}
            onTestNotification={handleTestNotification}
            onShareApp={handleShareApp}
            onStartTour={onStartTour}
            onClose={handleClose}
          />

          <SettingsDiagnosticLogs
            logs={logs}
            showLogs={showLogs}
            onToggleShowLogs={() => setShowLogs(!showLogs)}
            onCopyLogs={handleCopyLogs}
            logsCopied={logsCopied}
            onClearLogs={() => {
              logger.clearLogs();
              triggerHapticFeedback('light');
            }}
          />
        </div>

        {savedNotice && (
          <div className="p-3 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 rounded-2xl text-xs font-bold text-center flex items-center justify-center gap-1.5 shadow-2xs">
            <Check className="w-4.5 h-4.5" />
            <span>¡Ajustes guardados correctamente!</span>
          </div>
        )}

        <button
          onClick={handleSave}
          className="w-full py-3.5 sm:py-4 rounded-2xl tactile-btn-primary font-heading font-black text-sm cursor-pointer shadow-md tracking-wide"
        >
          Guardar Cambios
        </button>

        <button
          onClick={async () => {
            // Enviar a la nube el progreso pendiente antes de borrarlo de este dispositivo
            const uploaded = await flushProgressBeforeLogout();
            // Solo el servidor puede cerrar la sesión: sin su respuesta no se borra nada
            const closed = await fetch('/api/auth/logout', { method: 'POST', signal: AbortSignal.timeout(8000) })
              .then((res) => res.ok)
              .catch(() => false);
            if (!closed) {
              resumeAccountSync();
              toast({
                variant: 'destructive',
                title: 'No se pudo cerrar la sesión',
                description: 'Revisa tu conexión a internet e inténtalo de nuevo.',
              });
              return;
            }
            clearSessionClientCache();
            // Lo que no llegó a la nube se conserva para cuando vuelva esta misma cuenta;
            // si entra otra, el inicio de sesión lo borra
            if (uploaded) clearAccountProgressStorage({ clearOwner: true });
            window.location.href = '/login';
          }}
          className="w-full py-3 rounded-2xl border border-red-500/20 text-red-500 font-heading font-bold text-xs cursor-pointer transition-colors"
        >
          Cerrar Sesión
        </button>

        {/* Minimalist Build & Version Footer */}
        <div className="pt-3 pb-1 text-center select-none">
          <p className="text-[10px] font-mono tracking-wider text-slate-400 dark:text-slate-500 uppercase flex items-center justify-center gap-1.5 opacity-80">
            <span>AfinApp {buildInfo.version}</span>
            <span className="text-slate-300 dark:text-slate-600">•</span>
            <span className="bg-slate-100 dark:bg-slate-800/80 px-1.5 py-0.5 rounded font-mono font-medium text-slate-500 dark:text-slate-400 border border-slate-200/50 dark:border-slate-700/50">
              #{buildInfo.commit}
            </span>
          </p>
        </div>
      </div>
    </div>
  );
};

export default SettingsModal;
