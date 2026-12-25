import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export type UserStatus = 'active' | 'blocked' | 'expired';
export type UserRole = 'student' | 'admin';

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  access_key: string;
  status: UserStatus;
  expires_at: string;
  created_at: string;
  notes?: string;
  role: UserRole;
  last_login_at?: string;
  token_version?: number;
}

export interface UserWithProgressRecord extends UserRecord {
  xp: number;
  level: number;
  streak: number;
  progress_updated_at?: string | null;
}

export class DuplicateEmailError extends Error {
  readonly status = 409;
  constructor(message = 'Ya existe otro alumno registrado con ese correo electronico.') {
    super(message);
    this.name = 'DuplicateEmailError';
  }
}

export interface UserProgressRecord {
  user_id: string;
  user_email: string;
  xp: number;
  level: number;
  streak: number;
  progress_data: string;
  updated_at: string;
}

import { executeD1Batch, executeD1Query as executeCloudflareQuery, isD1Configured, isProductionRuntime } from './d1Binding';

function isUniqueEmailViolation(err: unknown): boolean {
  const msg = String((err as { message?: unknown })?.message || err || '').toLowerCase();
  return msg.includes('unique constraint failed') && msg.includes('users.email');
}

interface LocalDatabaseState {
  users: UserRecord[];
  progress: UserProgressRecord[];
}

const DATA_DIR = path.join(process.cwd(), 'data');
const DB_FILE_PATH = path.join(DATA_DIR, 'afinapp_db.json');

function getOptionalDevSeedUsers(): UserRecord[] {
  const email = process.env.DEV_SEED_USER_EMAIL?.trim().toLowerCase();
  const accessKey = process.env.DEV_SEED_USER_KEY?.trim();
  if (!email || !accessKey || isProductionRuntime()) {
    return [];
  }

  const now = new Date();
  const plus30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
  return [
    {
      id: `usr_dev_${crypto.randomBytes(4).toString('hex')}`,
      name: process.env.DEV_SEED_USER_NAME?.trim() || 'Developer User',
      email,
      access_key: accessKey,
      status: 'active',
      expires_at: plus30Days,
      created_at: now.toISOString(),
      notes: 'Seed local provista por DEV_SEED_USER_*',
      role: process.env.DEV_SEED_USER_ROLE === 'admin' ? 'admin' : 'student',
    },
  ];
}

function loadLocalState(): LocalDatabaseState {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DB_FILE_PATH)) {
      const initialState: LocalDatabaseState = {
        users: getOptionalDevSeedUsers(),
        progress: [],
      };
      fs.writeFileSync(DB_FILE_PATH, JSON.stringify(initialState, null, 2), 'utf-8');
      return initialState;
    }
    const raw = fs.readFileSync(DB_FILE_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      progress: Array.isArray(parsed.progress) ? parsed.progress : [],
    };
  } catch (err) {
    console.error('Error reading local AfinApp database file:', err);
    return {
      users: [],
      progress: [],
    };
  }
}

function saveLocalState(state: LocalDatabaseState, extraPatches: Record<string, any> = {}): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    let existingRaw: Record<string, any> = {};
    if (fs.existsSync(DB_FILE_PATH)) {
      try {
        const current = JSON.parse(fs.readFileSync(DB_FILE_PATH, 'utf-8'));
        if (current && typeof current === 'object' && !Array.isArray(current)) {
          existingRaw = current;
        }
      } catch {}
    }
    const merged = {
      ...existingRaw,
      ...extraPatches,
      users: state.users,
      progress: state.progress,
    };
    fs.writeFileSync(DB_FILE_PATH, JSON.stringify(merged, null, 2), 'utf-8');
  } catch (err) {
    console.error('Error writing to local AfinApp database file:', err);
  }
}

export function computeUserEffectiveStatus(user: UserRecord): {
  status: UserStatus;
  daysRemaining: number;
  isExpired: boolean;
  isBlocked: boolean;
} {
  const isBlocked = user.status === 'blocked';
  const now = Date.now();
  const expiryTime = new Date(user.expires_at).getTime();
  const hasValidExpiry = Number.isFinite(expiryTime);
  const diffMs = hasValidExpiry ? expiryTime - now : -1;
  const daysRemaining = hasValidExpiry ? Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24))) : 0;
  const isExpired = !hasValidExpiry || diffMs <= 0;

  let effectiveStatus: UserStatus = 'active';
  if (isBlocked) {
    effectiveStatus = 'blocked';
  } else if (isExpired) {
    effectiveStatus = 'expired';
  }

  return {
    status: effectiveStatus,
    daysRemaining,
    isExpired,
    isBlocked,
  };
}

let tokenVersionColumnEnsured = false;

export async function ensureTokenVersionColumn(): Promise<void> {
  if (tokenVersionColumnEnsured || !isD1Configured()) return;
  try {
    await executeCloudflareQuery(
      'ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1'
    );
  } catch (err: any) {
    const msg = String(err?.message || err || '').toLowerCase();
    if (!msg.includes('duplicate column')) {
      throw err;
    }
  }
  tokenVersionColumnEnsured = true;
}

export const userDb = {
  async getUserByEmail(email: string): Promise<UserRecord | null> {
    const normalized = email.trim().toLowerCase();
    if (isD1Configured()) {
      try {
        const rows = await executeCloudflareQuery(
          'SELECT * FROM users WHERE LOWER(email) = ? LIMIT 1',
          [normalized]
        );
        return rows[0] || null;
      } catch (e: any) {
        console.error('Cloudflare getUserByEmail error:', e);
        if (isProductionRuntime()) {
          throw new Error(`Error en D1 al buscar usuario por correo: ${e.message || e}`);
        }
      }
    }

    const state = loadLocalState();
    return state.users.find((u) => u.email.toLowerCase() === normalized) || null;
  },

  async getUserByKey(key: string): Promise<UserRecord | null> {
    const cleanKey = key.trim();
    if (isD1Configured()) {
      try {
        const rows = await executeCloudflareQuery(
          'SELECT * FROM users WHERE access_key = ? LIMIT 1',
          [cleanKey]
        );
        return rows[0] || null;
      } catch (e: any) {
        console.error('Cloudflare getUserByKey error:', e);
        if (isProductionRuntime()) {
          throw new Error(`Error en D1 al buscar usuario por clave: ${e.message || e}`);
        }
      }
    }

    const state = loadLocalState();
    return state.users.find((u) => u.access_key === cleanKey) || null;
  },

  async getUserById(id: string): Promise<UserRecord | null> {
    if (isD1Configured()) {
      try {
        const rows = await executeCloudflareQuery(
          'SELECT * FROM users WHERE id = ? LIMIT 1',
          [id]
        );
        return rows[0] || null;
      } catch (e: any) {
        console.error('Cloudflare getUserById error:', e);
        if (isProductionRuntime()) {
          throw new Error(`Error en D1 al buscar usuario por ID: ${e.message || e}`);
        }
      }
    }

    const state = loadLocalState();
    return state.users.find((u) => u.id === id) || null;
  },

  async listUsers(search?: string): Promise<UserRecord[]> {
    let list: UserRecord[] = [];
    if (isD1Configured()) {
      try {
        list = await executeCloudflareQuery(
          'SELECT * FROM users ORDER BY created_at DESC'
        );
      } catch (e: any) {
        console.error('Cloudflare listUsers error:', e);
        if (isProductionRuntime()) {
          throw new Error(`Error en D1 al listar usuarios: ${e.message || e}`);
        }
        list = loadLocalState().users;
      }
    } else {
      list = loadLocalState().users;
    }

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (u) =>
          u.name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.access_key.toLowerCase().includes(q)
      );
    }

    return list.sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  },

  async listUsersWithProgress(search?: string): Promise<UserWithProgressRecord[]> {
    let list: UserWithProgressRecord[] = [];
    if (isD1Configured()) {
      try {
        await ensureTokenVersionColumn();
        const rows = await executeCloudflareQuery(
          `SELECT
             u.id, u.name, u.email, u.access_key, u.status, u.expires_at,
             u.created_at, u.notes, u.role, u.last_login_at,
             COALESCE(u.token_version, 1) AS token_version,
             COALESCE(p.xp, 0) AS xp,
             COALESCE(p.level, 1) AS level,
             COALESCE(p.streak, 0) AS streak,
             p.updated_at AS progress_updated_at
           FROM users u
           LEFT JOIN user_progress p ON p.user_id = u.id
           ORDER BY u.created_at DESC`
        );
        list = rows.map((row: any) => ({
          ...row,
          xp: Number(row.xp) || 0,
          level: Number(row.level) || 1,
          streak: Number(row.streak) || 0,
          progress_updated_at: row.progress_updated_at || null,
        }));
      } catch (e: any) {
        console.error('Cloudflare listUsersWithProgress error:', e);
        if (isProductionRuntime()) {
          throw new Error(`Error en D1 al listar usuarios con progreso: ${e.message || e}`);
        }
      }
    }

    if (list.length === 0 && !isD1Configured()) {
      const state = loadLocalState();
      list = state.users.map((u) => {
        const prog =
          state.progress.find(
            (p) => p.user_id === u.id || p.user_email.toLowerCase() === u.email.toLowerCase()
          ) || null;
        return {
          ...u,
          xp: prog?.xp || 0,
          level: prog?.level || 1,
          streak: prog?.streak || 0,
          progress_updated_at: prog?.updated_at || null,
        };
      });
    }

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (u) =>
          u.name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.access_key.toLowerCase().includes(q)
      );
    }

    return list.sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  },

  async createUser(data: {
    name: string;
    email: string;
    access_key: string;
    daysDuration: number;
    notes?: string;
    role?: UserRole;
  }): Promise<UserRecord> {
    const normalizedEmail = data.email.trim().toLowerCase();
    const cleanKey = data.access_key.trim();
    const now = new Date();
    const expiryDate = new Date(
      now.getTime() + Math.max(1, data.daysDuration) * 24 * 60 * 60 * 1000
    );

    const newUser: UserRecord = {
      id: `usr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      name: data.name.trim(),
      email: normalizedEmail,
      access_key: cleanKey,
      status: 'active',
      expires_at: expiryDate.toISOString(),
      created_at: now.toISOString(),
      notes: data.notes?.trim() || '',
      role: data.role || 'student',
    };

    if (isD1Configured()) {
      try {
        await executeCloudflareQuery(
          `INSERT INTO users (id, name, email, access_key, status, expires_at, created_at, notes, role)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newUser.id,
            newUser.name,
            newUser.email,
            newUser.access_key,
            newUser.status,
            newUser.expires_at,
            newUser.created_at,
            newUser.notes,
            newUser.role,
          ]
        );
        return newUser;
      } catch (e: any) {
        // Dos altas simultáneas del mismo correo: la segunda es un duplicado, no un fallo del servidor
        if (isUniqueEmailViolation(e)) throw new DuplicateEmailError();
        console.error('Cloudflare createUser error:', e);
        throw new Error(`Error al registrar alumno en D1: ${e.message || e}`);
      }
    }

    const state = loadLocalState();
    const filtered = state.users.filter((u) => u.email !== normalizedEmail);
    filtered.unshift(newUser);
    saveLocalState({ ...state, users: filtered });
    return newUser;
  },

  async updateUser(id: string, updates: Partial<UserRecord>): Promise<UserRecord | null> {
    const ALLOWED_COLUMNS = new Set([
      'name',
      'email',
      'access_key',
      'status',
      'expires_at',
      'notes',
      'role',
      'last_login_at',
    ]);
    const sanitizedUpdates: Record<string, any> = {};
    for (const key of Object.keys(updates)) {
      const val = (updates as any)[key];
      if (ALLOWED_COLUMNS.has(key) && val !== undefined) {
        sanitizedUpdates[key] = key === 'email' && typeof val === 'string' ? val.trim().toLowerCase() : val;
      }
    }

    if (typeof sanitizedUpdates.email === 'string') {
      const conflict = await this.getUserByEmail(sanitizedUpdates.email);
      if (conflict && conflict.id !== id) {
        throw new DuplicateEmailError();
      }
    }

    let bumpTokenVersion = sanitizedUpdates.status === 'blocked';
    if (sanitizedUpdates.access_key !== undefined) {
      const existing = await this.getUserById(id);
      if (!existing) return null;
      if (sanitizedUpdates.access_key !== existing.access_key) {
        bumpTokenVersion = true;
      }
    }

    const validFields = Object.keys(sanitizedUpdates);

    if (isD1Configured()) {
      if (validFields.length === 0 && !bumpTokenVersion) {
        return this.getUserById(id);
      }

      try {
        if (bumpTokenVersion) {
          await ensureTokenVersionColumn();
        }
        const assignments = validFields.map((f) => `\`${f}\` = ?`);
        if (bumpTokenVersion) {
          assignments.push('token_version = COALESCE(token_version, 1) + 1');
        }
        const values = validFields.map((f) => sanitizedUpdates[f]);
        await executeCloudflareQuery(
          `UPDATE users SET ${assignments.join(', ')} WHERE id = ?`,
          [...values, id]
        );
        return this.getUserById(id);
      } catch (e: any) {
        if (isUniqueEmailViolation(e)) throw new DuplicateEmailError();
        console.error('Cloudflare updateUser error:', e);
        throw new Error(`Error al actualizar alumno en D1: ${e.message || e}`);
      }
    }

    const state = loadLocalState();
    const idx = state.users.findIndex((u) => u.id === id);
    if (idx === -1) return null;

    const current = state.users[idx];
    const nextTokenVersion = bumpTokenVersion
      ? (current.token_version ?? 1) + 1
      : current.token_version;

    state.users[idx] = {
      ...current,
      ...sanitizedUpdates,
      ...(nextTokenVersion !== undefined ? { token_version: nextTokenVersion } : {}),
    };
    saveLocalState(state);
    return state.users[idx];
  },

  async incrementUserTokenVersion(id: string): Promise<void> {
    if (!id) return;
    if (isD1Configured()) {
      try {
        await ensureTokenVersionColumn();
        await executeCloudflareQuery(
          'UPDATE users SET token_version = COALESCE(token_version, 1) + 1 WHERE id = ?',
          [id]
        );
        return;
      } catch (e: any) {
        console.error('Cloudflare incrementUserTokenVersion error:', e);
        throw new Error(`Error al revocar sesion en D1: ${e.message || e}`);
      }
    }

    const state = loadLocalState();
    const idx = state.users.findIndex((u) => u.id === id);
    if (idx >= 0) {
      state.users[idx] = {
        ...state.users[idx],
        token_version: (state.users[idx].token_version ?? 1) + 1,
      };
      saveLocalState(state);
    }
  },

  async renewUser(id: string, additionalDays: number): Promise<UserRecord | null> {
    const user = await this.getUserById(id);
    if (!user) return null;

    const currentExpiry = new Date(user.expires_at).getTime();
    const now = Date.now();
    const baseTime = Number.isFinite(currentExpiry) && currentExpiry > now ? currentExpiry : now;
    const newExpiry = new Date(
      baseTime + Math.max(1, additionalDays) * 24 * 60 * 60 * 1000
    ).toISOString();

    return this.updateUser(id, {
      expires_at: newExpiry,
      status: 'active',
    });
  },

  async toggleUserBlock(id: string): Promise<UserRecord | null> {
    const user = await this.getUserById(id);
    if (!user) return null;

    const nextStatus: UserStatus = user.status === 'blocked' ? 'active' : 'blocked';
    return this.updateUser(id, { status: nextStatus });
  },

  async deleteUser(id: string): Promise<boolean> {
    if (isD1Configured()) {
      try {
        // Las tablas sociales pueden no existir todavía: solo se incluyen las que hay
        const tableRows = await executeCloudflareQuery(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('friendships', 'singers', 'user_singer_codes')"
        );
        const tables = new Set(tableRows.map((r: any) => r.name));
        const ownCode = '(SELECT UPPER(singer_code) FROM user_singer_codes WHERE user_id = ?)';
        const statements: { sql: string; params: string[] }[] = [];
        if (tables.has('user_singer_codes')) {
          if (tables.has('friendships')) {
            statements.push({
              sql: `DELETE FROM friendships WHERE UPPER(user_code) = ${ownCode} OR UPPER(friend_code) = ${ownCode}`,
              params: [id, id],
            });
          }
          if (tables.has('singers')) {
            statements.push({ sql: `DELETE FROM singers WHERE UPPER(code) = ${ownCode}`, params: [id] });
          }
          statements.push({ sql: 'DELETE FROM user_singer_codes WHERE user_id = ?', params: [id] });
        }
        statements.push(
          { sql: 'DELETE FROM user_progress WHERE user_id = ?', params: [id] },
          { sql: 'DELETE FROM users WHERE id = ?', params: [id] }
        );
        await executeD1Batch(statements);
        return true;
      } catch (e: any) {
        console.error('Cloudflare deleteUser error:', e);
        throw new Error(`Error al eliminar alumno en D1: ${e.message || e}`);
      }
    }

    const state = loadLocalState();
    const nextUsers = state.users.filter((u) => u.id !== id);
    const nextProgress = state.progress.filter((p) => p.user_id !== id);
    const extraPatches: Record<string, any> = {};

    try {
      if (fs.existsSync(DB_FILE_PATH)) {
        const raw = JSON.parse(fs.readFileSync(DB_FILE_PATH, 'utf-8'));
        if (raw && typeof raw === 'object') {
          const singerCodes = raw.userSingerCodes && typeof raw.userSingerCodes === 'object'
            ? { ...raw.userSingerCodes }
            : null;
          const mappedCode = singerCodes && typeof singerCodes[id] === 'string'
            ? singerCodes[id].toUpperCase()
            : null;
          if (singerCodes && id in singerCodes) {
            delete singerCodes[id];
            extraPatches.userSingerCodes = singerCodes;
          }
          if (mappedCode && Array.isArray(raw.singers)) {
            extraPatches.singers = raw.singers.filter(
              (s: any) => typeof s?.code !== 'string' || s.code.toUpperCase() !== mappedCode
            );
          }
          if (mappedCode && Array.isArray(raw.friendships)) {
            extraPatches.friendships = raw.friendships.filter(
              (f: any) =>
                (typeof f?.user_code !== 'string' || f.user_code.toUpperCase() !== mappedCode) &&
                (typeof f?.friend_code !== 'string' || f.friend_code.toUpperCase() !== mappedCode)
            );
          }
        }
      }
    } catch {}

    saveLocalState({ ...state, users: nextUsers, progress: nextProgress }, extraPatches);
    return true;
  },

  async getUserProgress(userIdOrEmail: string): Promise<UserProgressRecord | null> {
    const rawTrimmed = userIdOrEmail.trim();
    const lowerNeedle = rawTrimmed.toLowerCase();
    if (!rawTrimmed) return null;

    if (isD1Configured()) {
      try {
        // Por ID va directo a la clave primaria; el OR con LOWER() obligaba a recorrer toda la tabla
        const rows = rawTrimmed.includes('@')
          ? await executeCloudflareQuery('SELECT * FROM user_progress WHERE LOWER(user_email) = ? LIMIT 1', [lowerNeedle])
          : await executeCloudflareQuery('SELECT * FROM user_progress WHERE user_id = ? LIMIT 1', [rawTrimmed]);
        if (rows[0]) return rows[0];
        return null;
      } catch (e: any) {
        console.error('Cloudflare getUserProgress error:', e);
        if (isProductionRuntime()) {
          throw new Error(`Error en D1 al consultar progreso: ${e.message || e}`);
        }
      }
    }

    const state = loadLocalState();
    return (
      state.progress.find(
        (p) => p.user_id === rawTrimmed || p.user_email.toLowerCase() === lowerNeedle
      ) || null
    );
  },

  /**
   * Guarda solo si la fila sigue en la versión que leyó quien escribe (null = aún no existe).
   * Devuelve null si otro dispositivo o el panel la cambió antes.
   */
  async saveUserProgressIfUnchanged(
    data: { userId: string; userEmail: string; xp: number; level: number; streak: number; progressData: string },
    expectedVersion: string | null
  ): Promise<UserProgressRecord | null> {
    // La versión es la fecha de guardado: siempre avanza, aunque dos escrituras caigan en el mismo milisegundo
    const previousMs = expectedVersion ? new Date(expectedVersion).getTime() : NaN;
    const nextMs = Number.isFinite(previousMs) ? Math.max(Date.now(), previousMs + 1) : Date.now();
    const record: UserProgressRecord = {
      user_id: data.userId,
      user_email: data.userEmail.toLowerCase(),
      xp: data.xp,
      level: data.level,
      streak: data.streak,
      progress_data: data.progressData,
      updated_at: new Date(nextMs).toISOString(),
    };

    if (isD1Configured()) {
      const values = [record.user_email, record.xp, record.level, record.streak, record.progress_data, record.updated_at];
      try {
        const rows =
          expectedVersion === null
            ? await executeCloudflareQuery(
                `INSERT INTO user_progress (user_email, xp, level, streak, progress_data, updated_at, user_id)
                 VALUES (?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(user_id) DO NOTHING
                 RETURNING user_id`,
                [...values, record.user_id]
              )
            : await executeCloudflareQuery(
                `UPDATE user_progress
                 SET user_email = ?, xp = ?, level = ?, streak = ?, progress_data = ?, updated_at = ?
                 WHERE user_id = ? AND updated_at = ?
                 RETURNING user_id`,
                [...values, record.user_id, expectedVersion]
              );
        return rows.length > 0 ? record : null;
      } catch (e: any) {
        console.error('Cloudflare saveUserProgressIfUnchanged error:', e);
        throw new Error(`Error en D1 al guardar progreso: ${e.message || e}`);
      }
    }

    const state = loadLocalState();
    const index = state.progress.findIndex((p) => p.user_id === data.userId);
    if ((index >= 0 ? state.progress[index].updated_at : null) !== expectedVersion) return null;
    if (index >= 0) state.progress[index] = record;
    else state.progress.push(record);
    saveLocalState(state);
    return record;
  },

  async saveUserProgress(data: {
    userId: string;
    userEmail: string;
    xp: number;
    level: number;
    streak: number;
    progressData: string;
  }): Promise<UserProgressRecord> {
    const now = new Date().toISOString();
    const record: UserProgressRecord = {
      user_id: data.userId,
      user_email: data.userEmail.toLowerCase(),
      xp: data.xp,
      level: data.level,
      streak: data.streak,
      progress_data: data.progressData,
      updated_at: now,
    };

    if (isD1Configured()) {
      try {
        await executeCloudflareQuery(
          `INSERT INTO user_progress (user_id, user_email, xp, level, streak, progress_data, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             user_email = excluded.user_email,
             xp = excluded.xp,
             level = excluded.level,
             streak = excluded.streak,
             progress_data = excluded.progress_data,
             updated_at = excluded.updated_at`,
          [
            record.user_id,
            record.user_email,
            record.xp,
            record.level,
            record.streak,
            record.progress_data,
            record.updated_at,
          ]
        );
        return record;
      } catch (e: any) {
        console.error('Cloudflare saveUserProgress error:', e);
        throw new Error(`Error en D1 al guardar progreso: ${e.message || e}`);
      }
    }

    const state = loadLocalState();
    const existingIndex = state.progress.findIndex(
      (p) => p.user_id === data.userId || p.user_email.toLowerCase() === data.userEmail.toLowerCase()
    );

    if (existingIndex >= 0) {
      state.progress[existingIndex] = record;
    } else {
      state.progress.push(record);
    }

    saveLocalState(state);
    return record;
  },
};
