import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest, getCorsHeaders } from '@/lib/adminAuth';
import { executeD1Query, isD1Configured } from '@/lib/d1Binding';
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.join(process.cwd(), 'data');
const DB_FILE_PATH = path.join(DATA_DIR, 'afinapp_db.json');

async function queryOptionalTable(sql: string): Promise<any[]> {
  try {
    return await executeD1Query(sql);
  } catch {
    return [];
  }
}

async function runChunked<T>(
  items: T[],
  chunkSize: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    await Promise.all(chunk.map(worker));
  }
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function GET(request: NextRequest) {
  if (!verifyAdminRequest(request)) {
    return NextResponse.json({ error: 'No autorizado como administrador.' }, { status: 401, headers: getCorsHeaders(request) });
  }

  try {
    if (isD1Configured()) {
      const [users, progress, singers, friendships, duelRecords, duelRooms] = await Promise.all([
        executeD1Query('SELECT * FROM users ORDER BY created_at DESC'),
        queryOptionalTable('SELECT * FROM user_progress ORDER BY updated_at DESC'),
        queryOptionalTable('SELECT * FROM singers ORDER BY total_xp DESC'),
        queryOptionalTable('SELECT * FROM friendships'),
        queryOptionalTable('SELECT * FROM duel_records ORDER BY created_at DESC'),
        queryOptionalTable('SELECT * FROM duel_rooms ORDER BY created_at DESC'),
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
          duel_rooms: duelRooms,
        },
      }, { headers: getCorsHeaders(request) });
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
    return NextResponse.json(
      { error: err?.message || 'Error al generar copia de seguridad.' },
      { status: 500, headers: getCorsHeaders(request) }
    );
  }
}

export async function POST(request: NextRequest) {
  if (!verifyAdminRequest(request)) {
    return NextResponse.json({ error: 'No autorizado como administrador.' }, { status: 401, headers: getCorsHeaders(request) });
  }

  try {
    const body = await request.json();
    const backupData = body.backup || body;

    if (!backupData || !Array.isArray(backupData.users)) {
      return NextResponse.json(
        { error: 'Archivo de copia de seguridad invalido. Falta lista de usuarios.' },
        { status: 400, headers: getCorsHeaders(request) }
      );
    }

    if (isD1Configured()) {
      let restoredUsers = 0;
      let restoredProgress = 0;

      const validUsers = backupData.users.filter((u: any) => u?.id && u?.email && u?.access_key);
      await runChunked(validUsers, 10, async (u: any) => {
        await executeD1Query(
          `INSERT INTO users (id, name, email, access_key, status, expires_at, created_at, notes, role, last_login_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             email = excluded.email,
             access_key = excluded.access_key,
             status = excluded.status,
             expires_at = excluded.expires_at,
             notes = excluded.notes,
             role = excluded.role,
             last_login_at = excluded.last_login_at`,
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
          ]
        );
        restoredUsers++;
      });

      if (Array.isArray(backupData.progress)) {
        const validProgress = backupData.progress.filter((p: any) => p?.user_id && p?.user_email);
        await runChunked(validProgress, 10, async (p: any) => {
          await executeD1Query(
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
              Number(p.xp || 0),
              Number(p.level || 1),
              Number(p.streak || 0),
              typeof p.progress_data === 'string' ? p.progress_data : JSON.stringify(p.progress_data || {}),
              String(p.updated_at || new Date().toISOString()),
            ]
          );
          restoredProgress++;
        });
      }

      if (Array.isArray(backupData.singers)) {
        const validSingers = backupData.singers.filter((s: any) => s?.code && s?.name);
        await runChunked(validSingers, 10, async (s: any) => {
          await executeD1Query(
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
              Number(s.level || 1),
              String(s.level_title || 'Cantante Principiante'),
              Number(s.streak || 0),
              Number(s.xp_this_week || 0),
              Number(s.total_xp || 0),
              String(s.vocal_range || 'Rango Vocal por Evaluar'),
              String(s.status_text || ''),
              Number(s.stability_score ?? 85),
              Number(s.lessons_completed ?? 0),
              Number(s.practice_minutes ?? 0),
              Number(s.badges_count ?? 0),
              String(s.last_active_at || new Date().toISOString()),
              String(s.created_at || new Date().toISOString()),
            ]
          );
        });
      }

      if (Array.isArray(backupData.friendships)) {
        const validFriendships = backupData.friendships.filter((f: any) => f?.user_code && f?.friend_code);
        await runChunked(validFriendships, 10, async (f: any) => {
          await executeD1Query(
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
        await runChunked(validDuels, 10, async (d: any) => {
          await executeD1Query(
            `INSERT OR IGNORE INTO duel_records (id, duel_type, challenger_code, opponent_code, target_note, challenger_score, opponent_score, winner_code, xp_awarded, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              String(d.id),
              String(d.duel_type || 'pitch_duel'),
              String(d.challenger_code).toUpperCase(),
              String(d.opponent_code).toUpperCase(),
              String(d.target_note || 'C4'),
              Number(d.challenger_score || 0),
              Number(d.opponent_score || 0),
              String(d.winner_code || d.challenger_code).toUpperCase(),
              Number(d.xp_awarded || 0),
              String(d.created_at || new Date().toISOString()),
            ]
          );
        });
      }

      return NextResponse.json({
        success: true,
        source: 'cloudflare-d1',
        message: 'Copia de seguridad restaurada exitosamente en Cloudflare D1.',
        usersCount: restoredUsers,
        progressCount: restoredProgress,
      }, { headers: getCorsHeaders(request) });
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
    return NextResponse.json(
      { error: err?.message || 'Error al restaurar copia de seguridad.' },
      { status: 500, headers: getCorsHeaders(request) }
    );
  }
}
