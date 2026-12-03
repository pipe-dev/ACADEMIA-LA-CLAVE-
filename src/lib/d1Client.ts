// Adaptador de base de datos D1 para Next.js con soporte primario Cloudflare D1 y fallback local solo en desarrollo
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  executeD1Query,
  executeD1Query as executeCloudflareQuery,
  isD1Configured,
  isProductionRuntime,
} from './d1Binding';

export type DuelType = 'pitch_duel' | 'rhythm_duel' | 'sky_run_duel' | 'rhythm_sphere_duel';

export interface SingerRow {
  code: string;
  name: string;
  avatar_url: string;
  level: number;
  level_title: string;
  streak: number;
  xp_this_week: number;
  total_xp: number;
  vocal_range: string;
  status_text?: string;
  stability_score?: number;
  lessons_completed?: number;
  practice_minutes?: number;
  badges_count?: number;
  last_active_at: string;
  created_at: string;
}

export interface DuelRecordRow {
  id: string;
  duel_type: DuelType;
  challenger_code: string;
  opponent_code: string;
  target_note: string;
  challenger_score: number;
  opponent_score: number;
  winner_code: string;
  xp_awarded: number;
  created_at: string;
}

export interface DuelRoomRow {
  room_id: string;
  duel_type: DuelType;
  challenger_code: string;
  opponent_code?: string;
  target_note: string;
  offer_sdp?: string;
  answer_sdp?: string;
  status: 'waiting' | 'connected' | 'completed' | 'expired';
  created_at: number;
}

interface D1StorageState {
  singers: SingerRow[];
  friendships: string[];
  duels: DuelRecordRow[];
  rooms: DuelRoomRow[];
  userSingerCodes?: Record<string, string>;
}

const DATA_DIR = path.join(process.cwd(), 'data');
const DB_FILE_PATH = path.join(DATA_DIR, 'afinapp_db.json');

const ALLOWED_DUEL_ROOM_COLUMNS = new Set<keyof DuelRoomRow>([
  'duel_type',
  'opponent_code',
  'target_note',
  'offer_sdp',
  'answer_sdp',
  'status',
]);

let userSingerCodeSchemaPromise: Promise<void> | null = null;

async function ensureUserSingerCodeSchema(): Promise<void> {
  if (!userSingerCodeSchemaPromise) {
    userSingerCodeSchemaPromise = executeD1Query(
      `CREATE TABLE IF NOT EXISTS user_singer_codes (
        user_id TEXT PRIMARY KEY,
        singer_code TEXT UNIQUE NOT NULL,
        created_at TEXT NOT NULL
      )`
    )
      .then(() => undefined)
      .catch((err) => {
        userSingerCodeSchemaPromise = null;
        throw err;
      });
  }
  return userSingerCodeSchemaPromise;
}

function loadLocalD1State(): D1StorageState {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DB_FILE_PATH)) {
      const raw = fs.readFileSync(DB_FILE_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      return {
        singers: Array.isArray(parsed.singers) ? parsed.singers : [],
        friendships: Array.isArray(parsed.friendships) ? parsed.friendships : [],
        duels: Array.isArray(parsed.duels) ? parsed.duels : [],
        rooms: Array.isArray(parsed.rooms) ? parsed.rooms : [],
        userSingerCodes:
          parsed.userSingerCodes && typeof parsed.userSingerCodes === 'object' && !Array.isArray(parsed.userSingerCodes)
            ? parsed.userSingerCodes
            : {},
      };
    }
  } catch (e) {
    console.error('Error reading local D1 state:', e);
  }

  return {
    singers: [],
    friendships: [],
    duels: [],
    rooms: [],
    userSingerCodes: {},
  };
}

function saveLocalD1State(state: Partial<D1StorageState>): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    let currentRaw: Record<string, unknown> = {};
    if (fs.existsSync(DB_FILE_PATH)) {
      try {
        currentRaw = JSON.parse(fs.readFileSync(DB_FILE_PATH, 'utf-8'));
      } catch {}
    }
    const merged = {
      ...currentRaw,
      ...state,
    };
    fs.writeFileSync(DB_FILE_PATH, JSON.stringify(merged, null, 2), 'utf-8');
  } catch (e) {
    console.error('Error writing local D1 state:', e);
  }
}

function computeHeadToHeadFromDuels(
  duels: DuelRecordRow[],
  userCode: string,
  friendCode: string
) {
  let userWins = 0;
  let friendWins = 0;
  let lastDuel: DuelRecordRow | null = null;

  for (const d of duels) {
    if (d.winner_code === userCode) userWins++;
    else if (d.winner_code === friendCode) friendWins++;
    lastDuel = d;
  }

  return {
    totalDuels: duels.length,
    userWins,
    friendWins,
    lastDuelNote: lastDuel?.target_note,
    lastDuelScore: lastDuel
      ? lastDuel.challenger_code === userCode
        ? lastDuel.challenger_score
        : lastDuel.opponent_score
      : undefined,
  };
}

export const d1Db = {
  async getBoundSingerCode(userId: string): Promise<string | null> {
    if (!userId) return null;
    if (isD1Configured()) {
      try {
        await ensureUserSingerCodeSchema();
        const rows = await executeCloudflareQuery(
          'SELECT singer_code FROM user_singer_codes WHERE user_id = ? LIMIT 1',
          [userId]
        );
        return rows[0]?.singer_code ? String(rows[0].singer_code).toUpperCase() : null;
      } catch (e) {
        console.error('Cloudflare getBoundSingerCode error:', e);
        if (isProductionRuntime()) throw e;
      }
    }
    const local = loadLocalD1State();
    const mapped = local.userSingerCodes?.[userId];
    return mapped ? mapped.toUpperCase() : null;
  },

  async getOrClaimUserSingerCode(
    userId: string,
    preferredCode?: string
  ): Promise<{ ok: true; code: string } | { ok: false; error: string }> {
    const cleanReq =
      typeof preferredCode === 'string'
        ? preferredCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32)
        : '';
    const isGenericDefault = !cleanReq || cleanReq === 'CLAVE-7782';
    const derivedCode = `CLAVE-${crypto.createHash('sha256').update(userId).digest('hex').slice(0, 8).toUpperCase()}`;

    if (isD1Configured()) {
      try {
        await ensureUserSingerCodeSchema();
        const ownRows = await executeCloudflareQuery(
          'SELECT singer_code FROM user_singer_codes WHERE user_id = ? LIMIT 1',
          [userId]
        );
        const existingBound = ownRows[0]?.singer_code ? String(ownRows[0].singer_code).toUpperCase() : null;
        if (existingBound) {
          if (!isGenericDefault && cleanReq !== existingBound) {
            return { ok: false, error: 'El codigo de cantante no corresponde a tu cuenta.' };
          }
          return { ok: true, code: existingBound };
        }

        let candidateCode = isGenericDefault ? derivedCode : cleanReq;
        if (!isGenericDefault) {
          const claimedRows = await executeCloudflareQuery(
            'SELECT user_id FROM user_singer_codes WHERE UPPER(singer_code) = ? LIMIT 1',
            [cleanReq]
          );
          if (claimedRows[0]?.user_id && claimedRows[0].user_id !== userId) {
            return { ok: false, error: 'Este codigo de cantante ya pertenece a otro usuario.' };
          }
          const legacySingerRows = await executeCloudflareQuery(
            'SELECT code FROM singers WHERE UPPER(code) = ? LIMIT 1',
            [cleanReq]
          );
          if (legacySingerRows[0]?.code) {
            candidateCode = derivedCode;
          }
        }

        const now = new Date().toISOString();
        await executeCloudflareQuery(
          'INSERT OR IGNORE INTO user_singer_codes (user_id, singer_code, created_at) VALUES (?, ?, ?)',
          [userId, candidateCode, now]
        );
        const finalRows = await executeCloudflareQuery(
          'SELECT singer_code FROM user_singer_codes WHERE user_id = ? LIMIT 1',
          [userId]
        );
        const finalCode = finalRows[0]?.singer_code ? String(finalRows[0].singer_code).toUpperCase() : '';
        if (!finalCode) {
          return { ok: false, error: 'No se pudo asignar codigo de cantante.' };
        }
        return { ok: true, code: finalCode };
      } catch (e) {
        console.error('Cloudflare getOrClaimUserSingerCode error:', e);
        if (isProductionRuntime()) throw e;
      }
    }

    const local = loadLocalD1State();
    const map = { ...(local.userSingerCodes || {}) };
    if (map[userId]) {
      const bound = map[userId].toUpperCase();
      if (!isGenericDefault && cleanReq !== bound) {
        return { ok: false, error: 'El codigo de cantante no corresponde a tu cuenta.' };
      }
      return { ok: true, code: bound };
    }

    let candidateCode = isGenericDefault ? derivedCode : cleanReq;
    if (!isGenericDefault) {
      const takenByOther = Object.entries(map).some(
        ([uid, code]) => uid !== userId && code.toUpperCase() === cleanReq
      );
      if (takenByOther) {
        return { ok: false, error: 'Este codigo de cantante ya pertenece a otro usuario.' };
      }
      if (local.singers.some((s) => s.code.toUpperCase() === cleanReq)) {
        candidateCode = derivedCode;
      }
    }
    map[userId] = candidateCode;
    saveLocalD1State({ userSingerCodes: map });
    return { ok: true, code: candidateCode };
  },

  async upsertSinger(singer: Partial<SingerRow> & { code: string; name: string }): Promise<SingerRow> {
    const cleanCode = singer.code.trim().toUpperCase();
    const now = new Date().toISOString();

    if (isD1Configured()) {
      try {
        const rows = await executeCloudflareQuery(
          'SELECT * FROM singers WHERE code = ? LIMIT 1',
          [cleanCode]
        );
        const existing = rows[0] as SingerRow | undefined;

        const updated: SingerRow = {
          code: cleanCode,
          name: singer.name,
          avatar_url: singer.avatar_url ?? existing?.avatar_url ?? '/avatars/avatar-soprano.svg',
          level: singer.level ?? existing?.level ?? 1,
          level_title: singer.level_title ?? existing?.level_title ?? 'Cantante Principiante',
          streak: singer.streak ?? existing?.streak ?? 0,
          xp_this_week: singer.xp_this_week ?? existing?.xp_this_week ?? 0,
          total_xp: singer.total_xp ?? existing?.total_xp ?? 0,
          vocal_range: singer.vocal_range ?? existing?.vocal_range ?? 'Rango Vocal por Evaluar',
          status_text: singer.status_text ?? existing?.status_text ?? '',
          stability_score: singer.stability_score ?? existing?.stability_score ?? 85,
          lessons_completed: singer.lessons_completed ?? existing?.lessons_completed ?? 0,
          practice_minutes: singer.practice_minutes ?? existing?.practice_minutes ?? 0,
          badges_count: singer.badges_count ?? existing?.badges_count ?? 0,
          last_active_at: now,
          created_at: existing?.created_at ?? now,
        };

        await executeCloudflareQuery(
          `INSERT INTO singers (code, name, avatar_url, level, level_title, streak, xp_this_week, total_xp, vocal_range, status_text, stability_score, lessons_completed, practice_minutes, badges_count, last_active_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(code) DO UPDATE SET
             name=excluded.name, avatar_url=excluded.avatar_url, level=excluded.level, level_title=excluded.level_title,
             streak=excluded.streak, xp_this_week=excluded.xp_this_week, total_xp=excluded.total_xp,
             vocal_range=excluded.vocal_range, status_text=excluded.status_text, stability_score=excluded.stability_score,
             lessons_completed=excluded.lessons_completed, practice_minutes=excluded.practice_minutes,
             badges_count=excluded.badges_count, last_active_at=excluded.last_active_at`,
          [
            updated.code, updated.name, updated.avatar_url, updated.level, updated.level_title,
            updated.streak, updated.xp_this_week, updated.total_xp, updated.vocal_range,
            updated.status_text, updated.stability_score, updated.lessons_completed,
            updated.practice_minutes, updated.badges_count, updated.last_active_at, updated.created_at,
          ]
        );
        return updated;
      } catch (e) {
        console.error('Cloudflare upsertSinger error:', e);
        if (isProductionRuntime()) throw e;
      }
    }

    const local = loadLocalD1State();
    const existing = local.singers.find((s) => s.code.toUpperCase() === cleanCode);
    const updated: SingerRow = {
      code: cleanCode,
      name: singer.name,
      avatar_url: singer.avatar_url ?? existing?.avatar_url ?? '/avatars/avatar-soprano.svg',
      level: singer.level ?? existing?.level ?? 1,
      level_title: singer.level_title ?? existing?.level_title ?? 'Cantante Principiante',
      streak: singer.streak ?? existing?.streak ?? 0,
      xp_this_week: singer.xp_this_week ?? existing?.xp_this_week ?? 0,
      total_xp: singer.total_xp ?? existing?.total_xp ?? 0,
      vocal_range: singer.vocal_range ?? existing?.vocal_range ?? 'Rango Vocal por Evaluar',
      status_text: singer.status_text ?? existing?.status_text ?? '',
      stability_score: singer.stability_score ?? existing?.stability_score ?? 85,
      lessons_completed: singer.lessons_completed ?? existing?.lessons_completed ?? 0,
      practice_minutes: singer.practice_minutes ?? existing?.practice_minutes ?? 0,
      badges_count: singer.badges_count ?? existing?.badges_count ?? 0,
      last_active_at: now,
      created_at: existing?.created_at ?? now,
    };

    const idx = local.singers.findIndex((s) => s.code.toUpperCase() === cleanCode);
    if (idx >= 0) {
      local.singers[idx] = updated;
    } else {
      local.singers.push(updated);
    }
    saveLocalD1State({ singers: local.singers });
    return updated;
  },

  async getSinger(code: string): Promise<SingerRow | null> {
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) return null;

    if (isD1Configured()) {
      try {
        const rows = await executeCloudflareQuery(
          'SELECT * FROM singers WHERE UPPER(code) = ? LIMIT 1',
          [cleanCode]
        );
        return (rows[0] as SingerRow) || null;
      } catch (e) {
        console.error('Cloudflare getSinger error:', e);
        if (isProductionRuntime()) throw e;
      }
    }

    const local = loadLocalD1State();
    return local.singers.find((s) => s.code.toUpperCase() === cleanCode) || null;
  },

  async getSingersByCodes(codes: string[]): Promise<SingerRow[]> {
    const cleanCodes = Array.from(
      new Set(
        codes
          .filter((c): c is string => typeof c === 'string')
          .map((c) => c.trim().toUpperCase())
          .filter(Boolean)
      )
    ).slice(0, 50);

    if (cleanCodes.length === 0) return [];

    if (isD1Configured()) {
      try {
        const placeholders = cleanCodes.map(() => '?').join(', ');
        const rows = await executeCloudflareQuery(
          `SELECT * FROM singers WHERE UPPER(code) IN (${placeholders}) ORDER BY xp_this_week DESC`,
          cleanCodes
        );
        return rows as SingerRow[];
      } catch (e) {
        console.error('Cloudflare getSingersByCodes error:', e);
        if (isProductionRuntime()) throw e;
      }
    }

    const local = loadLocalD1State();
    const codeSet = new Set(cleanCodes);
    return local.singers
      .filter((s) => codeSet.has(s.code.toUpperCase()))
      .sort((a, b) => b.xp_this_week - a.xp_this_week);
  },

  async addFriendship(userCode: string, friendCode: string): Promise<void> {
    const u = userCode.trim().toUpperCase();
    const f = friendCode.trim().toUpperCase();
    if (!u || !f || u === f) return;

    if (isD1Configured()) {
      const now = new Date().toISOString();
      try {
        await executeCloudflareQuery(
          `INSERT OR IGNORE INTO friendships (user_code, friend_code, created_at) VALUES (?, ?, ?)`,
          [u, f, now]
        );
        await executeCloudflareQuery(
          `INSERT OR IGNORE INTO friendships (user_code, friend_code, created_at) VALUES (?, ?, ?)`,
          [f, u, now]
        );
        return;
      } catch (e) {
        console.error('Cloudflare addFriendship error:', e);
        if (isProductionRuntime()) throw e;
      }
    }

    const local = loadLocalD1State();
    const set = new Set(local.friendships);
    set.add(`${u}:${f}`);
    set.add(`${f}:${u}`);
    local.friendships = Array.from(set);
    saveLocalD1State({ friendships: local.friendships });
  },

  async recordDuel(
    record: DuelRecordRow,
    options?: { allowOpponentReward?: boolean }
  ): Promise<void> {
    const cleanRecord: DuelRecordRow = {
      ...record,
      challenger_code: record.challenger_code.trim().toUpperCase(),
      opponent_code: record.opponent_code.trim().toUpperCase(),
      winner_code: record.winner_code.trim().toUpperCase(),
    };

    const challengerXp =
      cleanRecord.winner_code === cleanRecord.challenger_code
        ? cleanRecord.xp_awarded
        : Math.floor(cleanRecord.xp_awarded * 0.3);
    const opponentXp =
      cleanRecord.winner_code === cleanRecord.opponent_code
        ? cleanRecord.xp_awarded
        : Math.floor(cleanRecord.xp_awarded * 0.3);

    if (isD1Configured()) {
      const now = new Date().toISOString();
      try {
        await executeCloudflareQuery(
          `INSERT INTO duel_records (id, duel_type, challenger_code, opponent_code, target_note, challenger_score, opponent_score, winner_code, xp_awarded, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            cleanRecord.id,
            cleanRecord.duel_type,
            cleanRecord.challenger_code,
            cleanRecord.opponent_code,
            cleanRecord.target_note,
            cleanRecord.challenger_score,
            cleanRecord.opponent_score,
            cleanRecord.winner_code,
            cleanRecord.xp_awarded,
            cleanRecord.created_at,
          ]
        );

        await executeCloudflareQuery(
          `UPDATE singers
           SET xp_this_week = xp_this_week + ?, total_xp = total_xp + ?, status_text = ?, last_active_at = ?
           WHERE UPPER(code) = ?`,
          [
            challengerXp,
            challengerXp,
            `Duelo en ${cleanRecord.target_note} (${cleanRecord.challenger_score}%)`,
            now,
            cleanRecord.challenger_code,
          ]
        );

        if (options?.allowOpponentReward) {
          await executeCloudflareQuery(
            `UPDATE singers
             SET xp_this_week = xp_this_week + ?, total_xp = total_xp + ?, status_text = ?, last_active_at = ?
             WHERE UPPER(code) = ?`,
            [
              opponentXp,
              opponentXp,
              `Duelo en ${cleanRecord.target_note} (${cleanRecord.opponent_score}%)`,
              now,
              cleanRecord.opponent_code,
            ]
          );
        }
        return;
      } catch (e) {
        console.error('Cloudflare recordDuel error:', e);
        if (isProductionRuntime()) throw e;
      }
    }

    const local = loadLocalD1State();
    local.duels.push(cleanRecord);

    const challenger = local.singers.find((s) => s.code.toUpperCase() === cleanRecord.challenger_code);
    if (challenger) {
      challenger.xp_this_week += challengerXp;
      challenger.total_xp += challengerXp;
      challenger.status_text = `Duelo en ${cleanRecord.target_note} (${cleanRecord.challenger_score}%)`;
    }

    if (options?.allowOpponentReward) {
      const opponent = local.singers.find((s) => s.code.toUpperCase() === cleanRecord.opponent_code);
      if (opponent) {
        opponent.xp_this_week += opponentXp;
        opponent.total_xp += opponentXp;
        opponent.status_text = `Duelo en ${cleanRecord.target_note} (${cleanRecord.opponent_score}%)`;
      }
    }

    saveLocalD1State({ duels: local.duels, singers: local.singers });
  },

  async getHeadToHead(userCode: string, friendCode: string) {
    const cleanUser = userCode.trim().toUpperCase();
    const cleanFriend = friendCode.trim().toUpperCase();

    if (isD1Configured()) {
      try {
        const rows = await executeCloudflareQuery(
          `SELECT * FROM duel_records
           WHERE (UPPER(challenger_code) = ? AND UPPER(opponent_code) = ?)
              OR (UPPER(challenger_code) = ? AND UPPER(opponent_code) = ?)
           ORDER BY created_at ASC`,
          [cleanUser, cleanFriend, cleanFriend, cleanUser]
        );
        return computeHeadToHeadFromDuels(rows as DuelRecordRow[], cleanUser, cleanFriend);
      } catch (e) {
        console.error('Cloudflare getHeadToHead error:', e);
        if (isProductionRuntime()) throw e;
      }
    }

    const local = loadLocalD1State();
    const duels = local.duels.filter(
      (d) =>
        (d.challenger_code.toUpperCase() === cleanUser && d.opponent_code.toUpperCase() === cleanFriend) ||
        (d.challenger_code.toUpperCase() === cleanFriend && d.opponent_code.toUpperCase() === cleanUser)
    );
    return computeHeadToHeadFromDuels(duels, cleanUser, cleanFriend);
  },

  async createDuelRoom(room: DuelRoomRow): Promise<void> {
    if (isD1Configured()) {
      try {
        await executeCloudflareQuery(
          `INSERT INTO duel_rooms (room_id, duel_type, challenger_code, opponent_code, target_note, offer_sdp, answer_sdp, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(room_id) DO UPDATE SET
             duel_type = excluded.duel_type,
             challenger_code = excluded.challenger_code,
             opponent_code = excluded.opponent_code,
             target_note = excluded.target_note,
             offer_sdp = excluded.offer_sdp,
             answer_sdp = excluded.answer_sdp,
             status = excluded.status,
             created_at = excluded.created_at`,
          [
            room.room_id,
            room.duel_type,
            room.challenger_code,
            room.opponent_code ?? null,
            room.target_note,
            room.offer_sdp ?? null,
            room.answer_sdp ?? null,
            room.status,
            room.created_at,
          ]
        );
        return;
      } catch (e) {
        console.error('Cloudflare createDuelRoom error:', e);
        if (isProductionRuntime()) throw e;
      }
    }

    const local = loadLocalD1State();
    const filtered = local.rooms.filter((r) => r.room_id !== room.room_id);
    filtered.push(room);
    saveLocalD1State({ rooms: filtered });
  },

  async getDuelRoom(roomId: string): Promise<DuelRoomRow | null> {
    if (isD1Configured()) {
      try {
        const rows = await executeCloudflareQuery(
          'SELECT * FROM duel_rooms WHERE room_id = ? LIMIT 1',
          [roomId]
        );
        return (rows[0] as DuelRoomRow) || null;
      } catch (e) {
        console.error('Cloudflare getDuelRoom error:', e);
        if (isProductionRuntime()) throw e;
      }
    }

    const local = loadLocalD1State();
    return local.rooms.find((r) => r.room_id === roomId) || null;
  },

  async updateDuelRoom(roomId: string, updates: Partial<DuelRoomRow>): Promise<DuelRoomRow | null> {
    const validEntries = Object.entries(updates).filter(
      ([k, v]) => ALLOWED_DUEL_ROOM_COLUMNS.has(k as keyof DuelRoomRow) && v !== undefined
    );

    if (isD1Configured()) {
      try {
        if (validEntries.length > 0) {
          const setClause = validEntries.map(([k]) => `\`${k}\` = ?`).join(', ');
          const values = validEntries.map(([, v]) => v);
          await executeCloudflareQuery(
            `UPDATE duel_rooms SET ${setClause} WHERE room_id = ?`,
            [...values, roomId]
          );
        }
        return await this.getDuelRoom(roomId);
      } catch (e) {
        console.error('Cloudflare updateDuelRoom error:', e);
        if (isProductionRuntime()) throw e;
      }
    }

    const local = loadLocalD1State();
    const idx = local.rooms.findIndex((r) => r.room_id === roomId);
    if (idx === -1) return null;
    const filteredLocal: Partial<DuelRoomRow> = {};
    for (const [k, v] of validEntries) {
      (filteredLocal as any)[k] = v;
    }
    local.rooms[idx] = { ...local.rooms[idx], ...filteredLocal };
    saveLocalD1State({ rooms: local.rooms });
    return local.rooms[idx];
  },

  async claimCompletedDuelRoom(
    roomId: string,
    challengerCode: string,
    opponentCode: string
  ): Promise<DuelRoomRow | null> {
    const cleanRoomId = roomId.trim();
    const cleanA = challengerCode.trim().toUpperCase();
    const cleanB = opponentCode.trim().toUpperCase();
    if (!cleanRoomId || !cleanA || !cleanB) return null;

    if (isD1Configured()) {
      try {
        const rows = await executeCloudflareQuery(
          `UPDATE duel_rooms
           SET status = 'completed'
           WHERE room_id = ?
             AND status = 'connected'
             AND (
               (UPPER(challenger_code) = ? AND UPPER(opponent_code) = ?)
               OR
               (UPPER(challenger_code) = ? AND UPPER(opponent_code) = ?)
             )
           RETURNING *`,
          [cleanRoomId, cleanA, cleanB, cleanB, cleanA]
        );
        return (rows[0] as DuelRoomRow) || null;
      } catch (e) {
        console.error('Cloudflare claimCompletedDuelRoom error:', e);
        if (isProductionRuntime()) throw e;
      }
    }

    const local = loadLocalD1State();
    const idx = local.rooms.findIndex((r) => r.room_id === cleanRoomId);
    if (idx === -1) return null;
    const room = local.rooms[idx];
    const rA = room.challenger_code.toUpperCase();
    const rB = (room.opponent_code || '').toUpperCase();
    const isParticipantMatch = (rA === cleanA && rB === cleanB) || (rA === cleanB && rB === cleanA);
    if (room.status !== 'connected' || !isParticipantMatch) {
      return null;
    }
    local.rooms[idx] = { ...room, status: 'completed' };
    saveLocalD1State({ rooms: local.rooms });
    return local.rooms[idx];
  },

  async claimDuelRoomAnswer(
    roomId: string,
    opponentCode: string,
    answerSdp: string
  ): Promise<DuelRoomRow | null> {
    if (isD1Configured()) {
      try {
        const rows = await executeCloudflareQuery(
          `UPDATE duel_rooms
           SET opponent_code = ?, answer_sdp = ?, status = 'connected'
           WHERE room_id = ? AND status = 'waiting' AND (answer_sdp IS NULL OR answer_sdp = '')
           RETURNING *`,
          [opponentCode, answerSdp, roomId]
        );
        return (rows[0] as DuelRoomRow) || null;
      } catch (e) {
        console.error('Cloudflare claimDuelRoomAnswer error:', e);
        if (isProductionRuntime()) throw e;
      }
    }

    const local = loadLocalD1State();
    const idx = local.rooms.findIndex((r) => r.room_id === roomId);
    if (idx === -1) return null;
    const room = local.rooms[idx];
    if (room.status !== 'waiting' || room.answer_sdp) {
      return null;
    }
    local.rooms[idx] = {
      ...room,
      opponent_code: opponentCode,
      answer_sdp: answerSdp,
      status: 'connected',
    };
    saveLocalD1State({ rooms: local.rooms });
    return local.rooms[idx];
  },
};
