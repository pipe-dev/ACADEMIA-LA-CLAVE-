'use client';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Users } from 'lucide-react';
import confetti from 'canvas-confetti';
import { audioService } from '../utils/audioService';
import { DueloRapidoModal } from './DueloRapidoModal';
import { 
  FriendItem, 
  FriendsSectionProps, 
  INITIAL_DEMO_FRIENDS, 
  DEMO_FRIEND_DIRECTORY 
} from './friends/friendsTypes';
import { MyFriendCodeCard } from './friends/MyFriendCodeCard';
import { AddFriendForm } from './friends/AddFriendForm';
import { FriendsRankingList } from './friends/FriendsRankingList';
import { FriendDetailModal } from './friends/FriendDetailModal';
import { friendsSyncService } from '../utils/friendsSyncService';
import { CautionTapeRibbon } from './ui/CautionTapeRibbon';

export type { FriendItem } from './friends/friendsTypes';

// Pausado temporalmente hasta el lanzamiento de Duelos y Amigos (evita llamadas D1 en segundo plano)
const FRIENDS_NETWORK_SYNC_ENABLED = false;

export const FriendsSection: React.FC<FriendsSectionProps> = ({ userXp, userLevel, zenMode = false }) => {
  // Generate or read persistent My Friend Code
  const [myCode] = useState<string>(() => {
    try {
      const stored = localStorage.getItem('laclave_my_friend_code');
      if (stored) return stored;
      const randomNum = Math.floor(1000 + Math.random() * 9000);
      const newCode = `CLAVE-${randomNum}`;
      localStorage.setItem('laclave_my_friend_code', newCode);
      return newCode;
    } catch {
      return 'CLAVE-7782';
    }
  });

  const [friends, setFriends] = useState<FriendItem[]>(() => {
    try {
      const saved = localStorage.getItem('laclave_friends_list');
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.warn('Could not read friends list:', e);
    }
    return INITIAL_DEMO_FRIENDS;
  });

  const [inputCode, setInputCode] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [feedbackMsg, setFeedbackMsg] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [nudgeSentIds, setNudgeSentIds] = useState<Record<string, boolean>>({});
  const [isDuelModalOpen, setIsDuelModalOpen] = useState<boolean>(false);
  const [selectedDuelOpponent, setSelectedDuelOpponent] = useState<FriendItem | null>(null);
  const [selectedFriendForDetail, setSelectedFriendForDetail] = useState<FriendItem | null>(null);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id);
      fn();
    }, ms);
    timersRef.current.push(id);
  }, []);

  useEffect(() => {
    return () => {
      timersRef.current.forEach(clearTimeout);
      timersRef.current = [];
    };
  }, []);

  // Background sync: perfil propio y clasificacion en Cloudflare D1 (pausado mientras el módulo está oculto)
  useEffect(() => {
    if (!FRIENDS_NETWORK_SYNC_ENABLED) return;

    friendsSyncService.syncMyProfile({
      code: myCode,
      name: 'Tú',
      level: userLevel,
      xpThisWeek: userXp
    });

    friendsSyncService.fetchFriendsRanking(friends).then((refreshed) => {
      if (refreshed && refreshed.length > 0) {
        setFriends(refreshed);
      }
    });
  }, [myCode, userLevel, userXp]);

  const handleOpenDuel = (friend?: FriendItem) => {
    audioService.playOpenSound();
    setSelectedDuelOpponent(friend || null);
    setIsDuelModalOpen(true);
  };

  const handleSelectFriend = (friend: FriendItem) => {
    audioService.playSoftDing();
    setSelectedFriendForDetail(friend);
  };

  // Save friends list when updated
  useEffect(() => {
    try {
      localStorage.setItem('laclave_friends_list', JSON.stringify(friends));
    } catch (e) {
      console.warn('Could not save friends:', e);
    }
  }, [friends]);

  const copyToClipboardSafe = useCallback(async (text: string): Promise<boolean> => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    return false;
  }, []);

  const handleCopyCode = async () => {
    audioService.playClickSound();
    const ok = await copyToClipboardSafe(myCode);
    if (ok) {
      setCopied(true);
      scheduleTimer(() => setCopied(false), 2200);
    } else {
      setFeedbackMsg({ text: 'Copia manualmente tu código desde la tarjeta.', type: 'info' });
      scheduleTimer(() => setFeedbackMsg(null), 3000);
    }
  };

  const handleShareCode = async () => {
    audioService.playClickSound();
    const shareText = `¡Agrégame en La Clave Vocal con mi Código de Cantante: ${myCode}! Practiquemos solfeo y afinación juntos.`;

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Mi Código de La Clave Vocal',
          text: shareText,
          url: window.location.href
        });
        return;
      } catch {}
    }

    const ok = await copyToClipboardSafe(shareText);
    setFeedbackMsg({
      text: ok
        ? '¡Texto de invitación copiado al portapapeles!'
        : `Comparte tu código de cantante: ${myCode}`,
      type: ok ? 'success' : 'info',
    });
    scheduleTimer(() => setFeedbackMsg(null), 3000);
  };

  const handleAddFriendByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    audioService.playClickSound();

    const formattedCode = inputCode.trim().toUpperCase();

    if (!formattedCode) {
      setFeedbackMsg({ text: 'Escribe o pega un código de amigo válido.', type: 'error' });
      return;
    }

    if (formattedCode === myCode) {
      setFeedbackMsg({ text: '¡Este es tu propio código de cantante! Comparte este código con tus amigos.', type: 'info' });
      return;
    }

    const alreadyExists = friends.some(f => f.code === formattedCode);
    if (alreadyExists) {
      setFeedbackMsg({ text: 'Este cantante ya está en tu lista de amigos.', type: 'info' });
      return;
    }

    let friendToAdd: FriendItem;

    // Buscar únicamente registros reales en D1 o catálogo local conocido (sin inventar perfiles falsos)
    const searchRes = await friendsSyncService.searchFriendByCode(formattedCode);
    if (searchRes.found && searchRes.singer) {
      friendToAdd = searchRes.singer;
    } else if (DEMO_FRIEND_DIRECTORY[formattedCode]) {
      const demo = DEMO_FRIEND_DIRECTORY[formattedCode];
      friendToAdd = {
        ...demo,
        id: `friend_${Date.now()}`
      };
    } else {
      setFeedbackMsg({
        text: searchRes.message || 'No encontramos ningún cantante registrado con ese código.',
        type: 'error'
      });
      scheduleTimer(() => setFeedbackMsg(null), 3500);
      return;
    }

    setFriends(prev => [friendToAdd, ...prev]);
    setInputCode('');
    audioService.playSoftDing();
    
    confetti({
      particleCount: 70,
      spread: 60,
      origin: { y: 0.7 }
    });

    setFeedbackMsg({ text: `¡Has agregado a ${friendToAdd.name} como amigo!`, type: 'success' });
    scheduleTimer(() => setFeedbackMsg(null), 3500);
  };

  const handleSendNudge = (friend: FriendItem) => {
    audioService.playClickSound();
    audioService.playXpGainSound();
    setNudgeSentIds(prev => ({ ...prev, [friend.id]: true }));

    setFeedbackMsg({
      text: `¡Le enviaste un ánimo de canto a ${friend.name}!`,
      type: 'success'
    });

    scheduleTimer(() => setFeedbackMsg(null), 3000);
  };

  return (
    <div className="space-y-4 pt-2 relative rounded-3xl overflow-hidden p-1 sm:p-2 border border-dashed border-amber-500/30 bg-amber-500/5 select-none">
      {/* Cinta de precaución / construcción superior */}
      <CautionTapeRibbon
        text="Amigos & Retos en Construcción"
        angle="-rotate-[8deg]"
        size="md"
        className="-left-20 top-20"
      />

      {/* Cinta de precaución / construcción inferior cruzada */}
      <CautionTapeRibbon
        text="Disponible Próximamente"
        angle="rotate-[6deg]"
        size="md"
        className="-right-20 bottom-32"
      />

      {/* Capa de bloqueo e inhabilitación total para interacción */}
      <div 
        className="absolute inset-0 bg-slate-900/30 dark:bg-black/55 backdrop-blur-[1px] z-20 pointer-events-auto cursor-not-allowed rounded-3xl"
        title="Sección de Amigos y Retos en construcción"
      />

      {/* Contenido visual de la sección atenuado bajo la cinta */}
      <div className="opacity-40 pointer-events-none space-y-4">
        {/* Title & Section Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className={`p-2 rounded-2xl ${
              zenMode
                ? 'bg-[#26292f] text-[#e5b83b] border border-[#383c44]'
                : 'bg-indigo-50 dark:bg-indigo-950/70 text-[#4648d4] dark:text-[#c0c1ff]'
            }`}>
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h3 className={`font-heading font-extrabold text-base ${
                zenMode ? 'text-[#f0ebe1]' : 'text-[#0b1c30] dark:text-[#d3e4fe]'
              }`}>
                Amigos y Retos
              </h3>
              <p className="text-xs text-slate-400 font-medium">
                Conecta, compara progreso y desafía a otros cantantes
              </p>
            </div>
          </div>

          <span className={`text-xs font-extrabold px-3 py-1 rounded-full ${
            zenMode
              ? 'bg-[#26292f] text-[#e5b83b] border border-[#e5b83b]/30'
              : 'bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300'
          }`}>
            {friends.length} {friends.length === 1 ? 'Amigo' : 'Amigos'}
          </span>
        </div>

        {/* My Friend Code Card */}
        <MyFriendCodeCard
          myCode={myCode}
          zenMode={zenMode}
          onCopy={handleCopyCode}
          onShare={handleShareCode}
          copied={copied}
        />

        {/* Add Friend By Code Input Form */}
        <AddFriendForm
          inputCode={inputCode}
          setInputCode={setInputCode}
          onSubmit={handleAddFriendByCode}
          feedbackMsg={feedbackMsg}
          zenMode={zenMode}
        />

        {/* Friends List & Weekly Ranking */}
        <FriendsRankingList
          friends={friends}
          userXp={userXp}
          userLevel={userLevel}
          nudgeSentIds={nudgeSentIds}
          zenMode={zenMode}
          onSelectFriend={handleSelectFriend}
          onOpenDuel={handleOpenDuel}
          onSendNudge={handleSendNudge}
        />
      </div>

      {/* Friend Detail Modal */}
      <FriendDetailModal
        isOpen={Boolean(selectedFriendForDetail)}
        friend={selectedFriendForDetail}
        zenMode={zenMode}
        onClose={() => setSelectedFriendForDetail(null)}
        onOpenDuel={(friend) => {
          setSelectedFriendForDetail(null);
          handleOpenDuel(friend);
        }}
        onSendNudge={handleSendNudge}
        hasNudgeSent={Boolean(selectedFriendForDetail && nudgeSentIds[selectedFriendForDetail.id])}
      />

      {/* Duelo Rápido Modal */}
      <DueloRapidoModal
        isOpen={isDuelModalOpen}
        onClose={() => setIsDuelModalOpen(false)}
        opponent={selectedDuelOpponent}
      />
    </div>
  );
};

export default FriendsSection;
