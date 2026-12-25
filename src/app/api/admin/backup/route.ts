import { NextRequest, NextResponse } from 'next/server';
import { requireAdminAuth, getCorsHeaders } from '@/lib/adminAuth';
import { D1Statement, executeD1Batch, executeD1Query, isD1Configured, isProductionRuntime } from '@/lib/d1Binding';
import { ensureTokenVersionColumn } from '@/lib/userDb';
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.join(process.cwd(), 'data');
const DB_FILE_PATH = path.join(DATA_DIR, 'afinapp_db.json');
// La descarga no tiene tope: con pocos megas, la copia de una academia con fotos no se podría restaurar
const MAX_BACKUP_BYTES = 20 * 1024 * 1024;
const MAX_COLLECTION_ITEMS = 10000;

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

async function queryOptionalTable(sql: string): Promise<any[]> {
  try {
    return await executeD1Query(sql);
  } catch (err: any) {
    // Solo se tolera que la tabla no exista: ocultar otro error entregaría una copia incompleta como si fuera buena
    if (!String(err?.message || err || '').toLowerCase().includes('no such table')) throw err;
    return [];
  }
}

function toIsoDate(value: unknown): string {
  const date = new Date(typeof value === 'number' || typeof value === 'string' ? value : Date.now());
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function GET(request: NextRequest) {
  const authError = await requireAdminAuth(request, { scope: 'admin_backup_get', maxRequests: 10, windowMs: 60000 });
  if (authError) return authError;

  try {
    if (isD1Configured()) {
      const [users, progress, singers, friendships, duelRecords, userSingerCodes] = await Promise.all([
        executeD1Query('SELECT * FROM users ORDER BY created_at DESC'),
        queryOptionalTable('SELECT * FROM user_progress ORDER BY updated_at DESC'),
        queryOptionalTable('SELECT * FROM singers ORDER BY total_xp DESC'),
        queryOptionalTable('SELECT * FROM friendships'),
        queryOptionalTable('SELECT * FROM duel_records ORDER BY created_at DESC'),
        queryOptionalTable('SELECT * FROM user_singer_codes'),
      ]);

      return NextResponse.json({
        success: true,
        source: 'cloudflare-d1',
        exportedAt: new Date().toISOString(),
        backup: {
          users,
          progress,
          singers,
          friendships,
          duel_records: duelRecords,
          user_singer_codes: userSingerCodes,
        },
      }, { headers: getCorsHeaders(request) });
    }

    if (isProductionRuntime()) {
      return NextResponse.json(
        { error: 'Cloudflare D1 no esta configurado en produccion.' },
        { status: 503, headers: getCorsHeaders(request) }
      );
    }

    if (!fs.existsSync(DB_FILE_PATH)) {
      return NextResponse.json({ error: 'Base de datos no inicializada.' }, { status: 404, headers: getCorsHeaders(request) });
    }

    const raw = fs.readFileSync(DB_FILE_PATH, 'utf-8');
    const data = JSON.parse(raw);

    return NextResponse.json({
      success: true,
      source: 'local-json',
      exportedAt: new Date().toISOString(),
      backup: data,
    }, { headers: getCorsHeaders(request) });
  } catch (err: any) {
    console.error('[admin/backup GET] Error:', err);
    return NextResponse.json(
      { error: 'Error al generar copia de seguridad.' },
      { status: 500, headers: getCorsHeaders(request) }
    );
  }
}

export async function POST(request: NextRequest) {
  const authError = await requireAdminAuth(request, { scope: 'admin_backup_post', maxRequests: 10, windowMs: 60000 });
  if (authError) return authError;

  try {
    const contentLength = Number(request.headers.get('content-length') || 0);
    if (contentLength > MAX_BACKUP_BYTES) {
      return NextResponse.json(
        { error: 'El archivo de respaldo excede el limite maximo de 20 MB.' },
        { status: 413, headers: getCorsHeaders(request) }
      );
    }

    const rawBodyText = await request.text();
    if (Buffer.byteLength(rawBodyText, 'utf8') > MAX_BACKUP_BYTES) {
      return NextResponse.json(
        { error: 'El archivo de respaldo excede el limite maximo de 20 MB.' },
        { status: 413, headers: getCorsHeaders(request) }
      );
    }

    let body: any = null;
    try {
      body = JSON.parse(rawBodyText);
    } catch {
      return NextResponse.json(
        { error: 'Cuerpo JSON invalido en archivo de respaldo.' },
        { status: 400, headers: getCorsHeaders(request) }
      );
    }

    const backupData = body && typeof body === 'object' ? (body.backup || body) : null;

    if (!backupData || !Array.isArray(backupData.users) || backupData.users.length > MAX_COLLECTION_ITEMS) {
      return NextResponse.json(
        { error: 'Archivo de copia de seguridad invalido o fuera de rango.' },
        { status: 400, headers: getCorsHeaders(request) }
      );
    }

    for (const collection of [
      backupData.progress,
      backupData.singers,
      backupData.friendships,
      backupData.duel_records,
      backupData.duels,
      backupData.user_singer_codes,
    ]) {
      if (Array.isArray(collection) && collection.length > MAX_COLLECTION_ITEMS) {
        return NextResponse.json(
          { error: `Una coleccion excede el limite maximo de ${MAX_COLLECTION_ITEMS} registros.` },
          { status: 400, headers: getCorsHeaders(request) }
        );
      }
    }

    if (isD1Configured()) {
      // Todo el respaldo va en una sola transacción: o se restaura completo o no cambia nada
      await ensureTokenVersionColumn();
      const statements: D1Statement[] = [];
      let restoredProgress = 0;
      const queue = (sql: string, params: unknown[] = []) => statements.push({ sql, params });

      const validUsers = backupData.users.filter((u: any) => u?.id && u?.email && u?.access_key);
      validUsers.forEach((u: any) => {
        queue(
          `INSERT INTO users (id, name, email, access_key, status, expires_at, created_at, notes, role, last_login_at, token_version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             email = excluded.email,
             access_key = excluded.access_key,
             status = excluded.status,
             expires_at = excluded.expires_at,
             notes = excluded.notes,
             role = excluded.role,
             last_login_at = excluded.last_login_at,
             token_version = MAX(COALESCE(users.token_version, 1), excluded.token_version)
               + CASE WHEN users.access_key <> excluded.access_key OR excluded.status = 'blocked' THEN 1 ELSE 0 END`,
          [
            String(u.id),
            String(u.name || 'Vocalista'),
            String(u.email).toLowerCase(),
            String(u.access_key),
            String(u.status || 'active'),
            String(u.expires_at || new Date().toISOString()),
            String(u.created_at || new Date().toISOString()),
            String(u.notes || ''),
            u.role === 'admin' ? 'admin' : 'student',
            u.last_login_at ? String(u.last_login_at) : null,
            clampInt(u.token_version, 1, Number.MAX_SAFE_INTEGER, 1),
          ]
        );
      });

      if (Array.isArray(backupData.progress)) {
        const validProgress = backupData.progress.filter((p: any) => p?.user_id && p?.user_email);
        restoredProgress = validProgress.length;
        validProgress.forEach((p: any) => {
          queue(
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
              String(p.user_id),
              String(p.user_email).toLowerCase(),
              clampInt(p.xp, 0, 1_000_000, 0),
              clampInt(p.level, 1, 20, 1),
              clampInt(p.streak, 0, 10_000, 0),
              typeof p.progress_data === 'string' ? p.progress_data : JSON.stringify(p.progress_data || {}),
              String(p.updated_at || new Date().toISOString()),
            ]
          );
        });
      }

      if (Array.isArray(backupData.singers)) {
        const validSingers = backupData.singers.filter((s: any) => s?.code && s?.name);
        validSingers.forEach((s: any) => {
          queue(
            `INSERT INTO singers (code, name, avatar_url, level, level_title, streak, xp_this_week, total_xp, vocal_range, status_text, stability_score, lessons_completed, practice_minutes, badges_count, last_active_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(code) DO UPDATE SET
               name = excluded.name,
               avatar_url = excluded.avatar_url,
               level = excluded.level,
               level_title = excluded.level_title,
               streak = excluded.streak,
               xp_this_week = excluded.xp_this_week,
               total_xp = excluded.total_xp,
               vocal_range = excluded.vocal_range,
               status_text = excluded.status_text,
               stability_score = excluded.stability_score,
               lessons_completed = excluded.lessons_completed,
               practice_minutes = excluded.practice_minutes,
               badges_count = excluded.badges_count,
               last_active_at = excluded.last_active_at`,
            [
              String(s.code).toUpperCase(),
              String(s.name),
              String(s.avatar_url || '/avatars/avatar-soprano.svg'),
              clampInt(s.level, 1, 20, 1),
              String(s.level_title || 'Cantante Principiante'),
              clampInt(s.streak, 0, 10_000, 0),
              clampInt(s.xp_this_week, 0, 1_000_000, 0),
              clampInt(s.total_xp, 0, 10_000_000, 0),
              String(s.vocal_range || 'Rango Vocal por Evaluar'),
              String(s.status_text || ''),
              clampInt(s.stability_score, 0, 100, 85),
              clampInt(s.lessons_completed, 0, 10_000, 0),
              clampInt(s.practice_minutes, 0, 1_000_000, 0),
              clampInt(s.badges_count, 0, 50, 0),
              String(s.last_active_at || new Date().toISOString()),
              String(s.created_at || new Date().toISOString()),
            ]
          );
        });
      }

      if (Array.isArray(backupData.friendships)) {
        const validFriendships = backupData.friendships.filter((f: any) => f?.user_code && f?.friend_code);
        validFriendships.forEach((f: any) => {
          queue(
            `INSERT OR IGNORE INTO friendships (user_code, friend_code, created_at) VALUES (?, ?, ?)`,
            [
              String(f.user_code).toUpperCase(),
              String(f.friend_code).toUpperCase(),
              String(f.created_at || new Date().toISOString()),
            ]
          );
        });
      }

      const duelsList = Array.isArray(backupData.duel_records)
        ? backupData.duel_records
        : Array.isArray(backupData.duels)
          ? backupData.duels
          : [];
      if (duelsList.length > 0) {
        const validDuels = duelsList.filter((d: any) => d?.id && d?.challenger_code && d?.opponent_code);
        validDuels.forEach((d: any) => {
          queue(
            `INSERT OR IGNORE INTO duel_records (id, duel_type, challenger_code, opponent_code, target_note, challenger_score, opponent_score, winner_code, xp_awarded, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              String(d.id),
              String(d.duel_type || 'pitch_duel'),
              String(d.challenger_code).toUpperCase(),
              String(d.opponent_code).toUpperCase(),
              String(d.target_note || 'C4'),
              clampInt(d.challenger_score, 0, 10_000, 0),
              clampInt(d.opponent_score, 0, 10_000, 0),
              String(d.winner_code || d.challenger_code).toUpperCase(),
              clampInt(d.xp_awarded, 0, 1_000, 0),
              String(d.created_at || new Date().toISOString()),
            ]
          );
        });
      }

      const singerCodeEntries: Array<{ user_id: string; singer_code: string; created_at: any }> = Array.isArray(
        backupData.user_singer_codes
      )
        ? backupData.user_singer_codes
        : backupData.userSingerCodes && typeof backupData.userSingerCodes === 'object'
          ? Object.entries(backupData.userSingerCodes).map(([user_id, singer_code]) => ({
              user_id,
              singer_code: String(singer_code),
              created_at: Date.now(),
            }))
          : [];
      if (singerCodeEntries.length > 0) {
        queue(
          `CREATE TABLE IF NOT EXISTS user_singer_codes (
             user_id TEXT PRIMARY KEY,
             singer_code TEXT NOT NULL UNIQUE,
             created_at TEXT NOT NULL
           )`
        );
        const validMappings = singerCodeEntries.filter((m) => m?.user_id && m?.singer_code);
        validMappings.forEach((m) => {
          queue(
            `INSERT INTO user_singer_codes (user_id, singer_code, created_at)
             VALUES (?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET singer_code = excluded.singer_code`,
            [String(m.user_id), String(m.singer_code).toUpperCase(), toIsoDate(m.created_at)]
          );
        });
      }

      await executeD1Batch(statements);

      return NextResponse.json({
        success: true,
        source: 'cloudflare-d1',
        message: 'Copia de seguridad restaurada exitosamente en Cloudflare D1.',
        usersCount: validUsers.length,
        progressCount: restoredProgress,
      }, { headers: getCorsHeaders(request) });
    }

    if (isProductionRuntime()) {
      return NextResponse.json(
        { error: 'Cloudflare D1 no esta configurado en produccion.' },
        { status: 503, headers: getCorsHeaders(request) }
      );
    }

    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }

    fs.writeFileSync(DB_FILE_PATH, JSON.stringify(backupData, null, 2), 'utf-8');

    return NextResponse.json({
      success: true,
      source: 'local-json',
      message: 'Copia de seguridad restaurada exitosamente.',
      usersCount: backupData.users.length,
    }, { headers: getCorsHeaders(request) });
  } catch (err: any) {
    console.error('[admin/backup POST] Error:', err);
    return NextResponse.json(
      { error: 'Error al restaurar la copia de seguridad. No se aplico ningun cambio.' },
      { status: 500, headers: getCorsHeaders(request) }
    );
  }
}
