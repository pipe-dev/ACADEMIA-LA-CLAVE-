import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/authSession';
import { d1Db, DuelType } from '@/lib/d1Client';
import { checkRateLimitDistributed, sanitizeString } from '@/lib/securityService';

const ALLOWED_DUEL_TYPES = new Set<DuelType>([
  'pitch_duel',
  'rhythm_duel',
  'sky_run_duel',
  'rhythm_sphere_duel',
]);

const OFFLINE_OPPONENT_MARKERS = new Set(['LOCAL_P2', 'GHOST_RIVAL']);

export async function POST(req: Request) {
  try {
    const authUser = await getAuthUser(req);
    if (!authUser) {
      return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
    }

    const rate = await checkRateLimitDistributed(`friends_duel_${authUser.id}`, 30, 60000);
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Demasiadas solicitudes.' }, { status: 429 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Cuerpo JSON invalido.' }, { status: 400 });
    }

    const {
      challengerCode,
      opponentCode,
      targetNote,
      challengerScore,
      opponentScore,
      winnerCode,
      xpAwarded,
      duelType,
      roomId
    } = body;

    const cleanChallenger = typeof challengerCode === 'string' ? challengerCode.trim().toUpperCase().slice(0, 32) : '';
    const cleanOpponent = typeof opponentCode === 'string' ? opponentCode.trim().toUpperCase().slice(0, 32) : '';
    const cleanNote = sanitizeString(targetNote, 40);

    if (!cleanChallenger || !cleanOpponent || !cleanNote) {
      return NextResponse.json({ error: 'Faltan datos obligatorios del duelo' }, { status: 400 });
    }

    const ownership = await d1Db.getOrClaimUserSingerCode(authUser.id, cleanChallenger);
    if (!ownership.ok) {
      return NextResponse.json({ error: ownership.error }, { status: 403 });
    }
    const authoritativeChallenger = ownership.code;
    if (authoritativeChallenger === cleanOpponent) {
      return NextResponse.json({ error: 'No puedes registrar un duelo contra ti mismo.' }, { status: 400 });
    }

    let verifiedRoom = false;
    if (typeof roomId === 'string' && roomId.trim()) {
      const claimedRoom = await d1Db.claimCompletedDuelRoom(
        roomId.trim(),
        authoritativeChallenger,
        cleanOpponent
      );
      if (!claimedRoom) {
        return NextResponse.json(
          { error: 'Sala de duelo invalida o ya finalizada.' },
          { status: 403 }
        );
      }
      verifiedRoom = true;
    } else {
      const existingRealOpponent = await d1Db.getSinger(cleanOpponent);
      if (existingRealOpponent || !OFFLINE_OPPONENT_MARKERS.has(cleanOpponent)) {
        return NextResponse.json(
          { error: 'Los duelos contra otros usuarios requieren una sala WebRTC verificada.' },
          { status: 403 }
        );
      }
    }

    const duelRecordId = `duel_${crypto.randomUUID()}`;
    const effectiveType: DuelType = ALLOWED_DUEL_TYPES.has(duelType) ? duelType : 'pitch_duel';
    const safeChallengerScore = Number.isFinite(Number(challengerScore))
      ? Math.min(10000, Math.max(0, Math.round(Number(challengerScore))))
      : 0;
    const safeOpponentScore = Number.isFinite(Number(opponentScore))
      ? Math.min(10000, Math.max(0, Math.round(Number(opponentScore))))
      : 0;
    const normalizedWinner =
      typeof winnerCode === 'string' ? winnerCode.trim().toUpperCase().slice(0, 32) : '';
    const safeWinner =
      normalizedWinner === authoritativeChallenger ||
      normalizedWinner === cleanOpponent ||
      normalizedWinner === 'TIE'
        ? normalizedWinner
        : authoritativeChallenger;
    const safeXp = Number.isFinite(Number(xpAwarded))
      ? Math.min(150, Math.max(0, Math.round(Number(xpAwarded))))
      : 50;

    await d1Db.recordDuel(
      {
        id: duelRecordId,
        duel_type: effectiveType,
        challenger_code: authoritativeChallenger,
        opponent_code: cleanOpponent,
        target_note: cleanNote,
        challenger_score: safeChallengerScore,
        opponent_score: safeOpponentScore,
        winner_code: safeWinner,
        xp_awarded: safeXp,
        created_at: new Date().toISOString()
      },
      { allowOpponentReward: verifiedRoom }
    );

    const headToHead = await d1Db.getHeadToHead(authoritativeChallenger, cleanOpponent);

    return NextResponse.json({
      success: true,
      duelId: duelRecordId,
      headToHead
    });
  } catch {
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
