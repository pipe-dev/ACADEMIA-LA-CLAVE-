import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/authSession';
import { d1Db, DuelRoomRow, DuelType } from '@/lib/d1Client';
import { checkRateLimitDistributed, sanitizeString } from '@/lib/securityService';

const ROOM_TTL_MS = 10 * 60 * 1000;
const MAX_SDP_BYTES = 32768;
const ALLOWED_DUEL_TYPES = new Set<DuelType>([
  'pitch_duel',
  'rhythm_duel',
  'sky_run_duel',
  'rhythm_sphere_duel',
]);

function isValidSdpJson(raw: unknown, expectedType: 'offer' | 'answer'): raw is string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_SDP_BYTES) {
    return false;
  }
  try {
    const parsed = JSON.parse(raw);
    return Boolean(
      parsed &&
        typeof parsed === 'object' &&
        typeof parsed.sdp === 'string' &&
        parsed.sdp.trim().length > 0 &&
        parsed.type === expectedType
    );
  } catch {
    return false;
  }
}

// Crear sala con SDP Offer, unirse con SDP Answer o consultar estado
export async function POST(req: Request) {
  try {
    const authUser = await getAuthUser(req);
    if (!authUser) {
      return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
    }

    const rate = await checkRateLimitDistributed(`duel_room_post_${authUser.id}`, 40, 60000);
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Demasiadas solicitudes de duelo.' }, { status: 429 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Cuerpo JSON invalido.' }, { status: 400 });
    }
    const { action } = body;

    // 1. Crear Sala de Duelo
    if (action === 'create') {
      const { challengerCode, opponentCode, targetNote, offerSdp, duelType } = body;
      const cleanChallenger = typeof challengerCode === 'string' ? challengerCode.trim().toUpperCase().slice(0, 32) : '';
      const cleanOpponent = typeof opponentCode === 'string' ? opponentCode.trim().toUpperCase().slice(0, 32) : undefined;
      const cleanNote = sanitizeString(targetNote, 40);

      if (duelType !== undefined && !ALLOWED_DUEL_TYPES.has(duelType)) {
        return NextResponse.json({ error: 'Tipo de duelo invalido.' }, { status: 400 });
      }
      if (!cleanChallenger || !cleanNote || !isValidSdpJson(offerSdp, 'offer')) {
        return NextResponse.json({ error: 'Parametros de sala invalidos.' }, { status: 400 });
      }

      const ownership = await d1Db.getOrClaimUserSingerCode(authUser.id, cleanChallenger);
      if (!ownership.ok) {
        return NextResponse.json({ error: ownership.error }, { status: 403 });
      }
      if (cleanOpponent && cleanOpponent === ownership.code) {
        return NextResponse.json({ error: 'No puedes retarte a ti mismo.' }, { status: 400 });
      }

      const roomId = `room_${crypto.randomUUID()}`;
      const effectiveType: DuelType = duelType && ALLOWED_DUEL_TYPES.has(duelType) ? duelType : 'pitch_duel';

      const room: DuelRoomRow = {
        room_id: roomId,
        duel_type: effectiveType,
        challenger_code: ownership.code,
        opponent_code: cleanOpponent,
        target_note: cleanNote,
        offer_sdp: offerSdp,
        status: 'waiting',
        created_at: Date.now()
      };

      await d1Db.createDuelRoom(room);
      return NextResponse.json({ success: true, roomId, room });
    }

    // 2. Unirse a Sala y responder con SDP Answer
    if (action === 'join') {
      const { roomId, opponentCode, answerSdp } = body;
      if (typeof roomId !== 'string' || !roomId || !isValidSdpJson(answerSdp, 'answer')) {
        return NextResponse.json({ error: 'roomId y answerSdp validos son requeridos' }, { status: 400 });
      }

      const room = await d1Db.getDuelRoom(roomId);
      if (!room) {
        return NextResponse.json({ error: 'Sala no encontrada o expirada' }, { status: 404 });
      }
      if (Date.now() - room.created_at > ROOM_TTL_MS || room.status === 'expired') {
        return NextResponse.json({ error: 'La sala ha expirado' }, { status: 410 });
      }
      if (room.status !== 'waiting' || room.answer_sdp) {
        return NextResponse.json({ error: 'La sala ya no acepta participantes' }, { status: 409 });
      }

      const cleanOpponent = typeof opponentCode === 'string' ? opponentCode.trim().toUpperCase().slice(0, 32) : '';
      const ownership = await d1Db.getOrClaimUserSingerCode(authUser.id, cleanOpponent);
      if (!ownership.ok) {
        return NextResponse.json({ error: ownership.error }, { status: 403 });
      }
      if (room.challenger_code === ownership.code) {
        return NextResponse.json({ error: 'No puedes unirte a tu propia sala.' }, { status: 400 });
      }
      if (room.opponent_code && room.opponent_code.toUpperCase() !== ownership.code) {
        return NextResponse.json({ error: 'Sala reservada para otro participante' }, { status: 403 });
      }

      const updated = await d1Db.claimDuelRoomAnswer(roomId, ownership.code, answerSdp);
      if (!updated) {
        return NextResponse.json({ error: 'La sala ya no acepta participantes' }, { status: 409 });
      }

      return NextResponse.json({ success: true, room: updated });
    }

    return NextResponse.json({ error: 'Accion no valida' }, { status: 400 });
  } catch {
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}

// Consultar sala (polling de senalizacion)
export async function GET(req: Request) {
  try {
    const authUser = await getAuthUser(req);
    if (!authUser) {
      return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const roomId = searchParams.get('roomId');

    if (!roomId) {
      return NextResponse.json({ error: 'roomId requerido' }, { status: 400 });
    }

    const room = await d1Db.getDuelRoom(roomId);
    if (!room) {
      return NextResponse.json({ error: 'Sala no encontrada' }, { status: 404 });
    }
    if (Date.now() - room.created_at > ROOM_TTL_MS || room.status === 'expired') {
      return NextResponse.json({ error: 'La sala ha expirado' }, { status: 410 });
    }

    const callerCode = await d1Db.getBoundSingerCode(authUser.id);
    const isParticipant =
      Boolean(callerCode) &&
      (callerCode === room.challenger_code.toUpperCase() ||
        (room.opponent_code ? callerCode === room.opponent_code.toUpperCase() : false));
    if (!isParticipant) {
      return NextResponse.json({ error: 'No autorizado para consultar esta sala.' }, { status: 403 });
    }

    return NextResponse.json({ success: true, room });
  } catch {
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
