import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { timingSafeEqualString, sanitizeEmail, sanitizeString } from '../securityService';
import { computeUserEffectiveStatus, DuplicateEmailError, userDb, UserRecord } from '../userDb';
import { getLevelProgress } from '../../utils/levelHelper';
import { getAdminSecret, getCorsHeaders, requireAdminAuth, verifyAdminRequest } from '../adminAuth';
import { d1Db } from '../d1Client';
import { detectImageMagicBytes, scanImageBufferForMaliciousPayload } from '../../utils/imageSecurity';
import { signJwt, verifyJwt } from '../jwt';
import { getAuthUser } from '../authSession';
import { GET as getSessionRoute } from '../../app/api/auth/session/route';
import { POST as postLogoutRoute } from '../../app/api/auth/logout/route';
import { POST as postProgressRoute } from '../../app/api/user/progress/route';
import { GET as getDuelRoomRoute, POST as postDuelRoomRoute } from '../../app/api/duel/room/route';
import { POST as postFriendsDuelRoute } from '../../app/api/friends/duel/route';
import { POST as postFriendsProfileRoute } from '../../app/api/friends/profile/route';
import { PATCH as patchAdminUserRoute, DELETE as deleteAdminUserRoute } from '../../app/api/admin/users/[id]/route';
import { GET as getAdminBackupRoute, POST as postAdminBackupRoute } from '../../app/api/admin/backup/route';
import { POST as postUploadAvatarRoute } from '../../app/api/upload/avatar/route';
import { GET as getYtSearchRoute } from '../../app/api/yt-search/route';
import { GET as getYtAudioRoute } from '../../app/api/yt-audio/route';
import { signYtAudioToken, verifyYtAudioToken } from '../ytAudioToken';
import { GET as getLyricsRoute } from '../../app/api/lyrics/route';
import { GET as getTopTracksRoute } from '../../app/api/top-tracks/route';

console.log('--- Running securityService, userDb & levelHelper tests ---');

// 1. Constant-time equality across matching and mismatched string lengths
assert.equal(timingSafeEqualString('CLAVE2026', 'CLAVE2026'), true);
assert.equal(timingSafeEqualString('CLAVE2026', 'CLAVE2027'), false);
assert.equal(timingSafeEqualString('SHORT', 'MUCH_LONGER_SECRET_KEY'), false);
assert.equal(timingSafeEqualString('MUCH_LONGER_SECRET_KEY', 'SHORT'), false);
assert.equal(timingSafeEqualString('', ''), true);

// 2. sanitizeEmail must strip ASCII characters between + (43) and @ (64) such as , / : ; < = > ?
const dirty = '  Alumno,Prueba:Uno;<script>=?@LaClave.com  ';
assert.equal(sanitizeEmail(dirty), 'alumnopruebaunoscript@laclave.com');
assert.equal(sanitizeEmail('nombre+tag_1.2%3-4@dominio.co'), 'nombre+tag_1.2%3-4@dominio.co');

// 3. computeUserEffectiveStatus with corrupted/invalid dates must mark expired cleanly without NaN
const baseUser: UserRecord = {
  id: 'usr_test',
  name: 'Test',
  email: 'test@example.com',
  access_key: 'KEY123',
  status: 'active',
  expires_at: 'not-a-valid-date',
  created_at: new Date().toISOString(),
  role: 'student',
};

const invalidExpiryStatus = computeUserEffectiveStatus(baseUser);
assert.equal(invalidExpiryStatus.isExpired, true);
assert.equal(invalidExpiryStatus.status, 'expired');
assert.equal(invalidExpiryStatus.daysRemaining, 0);
assert.equal(Number.isNaN(invalidExpiryStatus.daysRemaining), false);

// 4. Intra-level XP progress calculation (Grave #7)
const midLevel10 = getLevelProgress(1760); // Tier 10: 1620 .. 1900 (span 280, halfway = 140)
assert.equal(midLevel10.level, 10);
assert.equal(midLevel10.currentXPInTier, 140);
assert.equal(midLevel10.tierSpan, 280);
assert.equal(midLevel10.percentage, 50);

// 5. Admin CORS allows decoupled local HTML viewers (Documents by Readdle / file:// / localhost) while blocking external web origins
const nullOriginCors = getCorsHeaders(
  new Request('https://afinapp.academiamusicallaclavepop.workers.dev/api/admin/verify', {
    headers: { origin: 'null' },
  })
);
assert.equal(nullOriginCors['Access-Control-Allow-Origin'], '*');
assert.equal(nullOriginCors['Access-Control-Allow-Credentials'], undefined);

const fileSchemeCors = getCorsHeaders(
  new Request('https://afinapp.academiamusicallaclavepop.workers.dev/api/admin/users', {
    headers: { origin: 'documents://localhost' },
  })
);
assert.equal(fileSchemeCors['Access-Control-Allow-Origin'], '*');

const localhostCors = getCorsHeaders(
  new Request('https://afinapp.academiamusicallaclavepop.workers.dev/api/admin/users', {
    headers: { origin: 'http://localhost:8080' },
  })
);
assert.equal(localhostCors['Access-Control-Allow-Origin'], 'http://localhost:8080');

const sameOriginCors = getCorsHeaders(
  new Request('https://afinapp.academiamusicallaclavepop.workers.dev/api/admin/verify', {
    headers: { origin: 'https://afinapp.academiamusicallaclavepop.workers.dev' },
  })
);
assert.equal(sameOriginCors['Access-Control-Allow-Origin'], 'https://afinapp.academiamusicallaclavepop.workers.dev');
assert.equal(sameOriginCors['Access-Control-Allow-Credentials'], 'true');

const untrustedCors = getCorsHeaders(
  new Request('https://afinapp.academiamusicallaclavepop.workers.dev/api/admin/verify', {
    headers: { origin: 'https://evil-attacker.example' },
  })
);
assert.equal(untrustedCors['Access-Control-Allow-Origin'], undefined);

const evilSchemeCors = getCorsHeaders(
  new Request('https://afinapp.academiamusicallaclavepop.workers.dev/api/admin/verify', {
    headers: { origin: 'evilscript://payload' },
  })
);
assert.equal(evilSchemeCors['Access-Control-Allow-Origin'], undefined);

// sanitizeString strips HTML/control chars without mangling quotes into HTML entities
assert.equal(
  sanitizeString("Ana O'Connor <script>alert(1)</script>\x00\nNota \"Pro\" <unclosed"),
  'Ana O\'Connor alert(1)\nNota "Pro" unclosed'
);

// GIF magic bytes must be rejected to match PNG/JPEG/WebP-only pipeline
assert.equal(detectImageMagicBytes(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0])).valid, false);

async function runIntegrationSecurityAssertions() {
  // 6. Full-buffer image polyglot scan (payload beyond first/last 4096 bytes must fail)
  const polyglot = new Uint8Array(60000);
  polyglot.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d], 0);
  const embeddedScript = new TextEncoder().encode('<script>alert(1)</script>');
  polyglot.set(embeddedScript, 25000);
  const midScan = scanImageBufferForMaliciousPayload(polyglot);
  assert.equal(midScan.safe, false, 'Mid-buffer polyglot <script> payload must be rejected');

  const cleanPng = new Uint8Array(60000);
  cleanPng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d], 0);
  assert.equal(scanImageBufferForMaliciousPayload(cleanPng).safe, true, 'Clean PNG buffer must pass');

  // 7. Isolated local DB checks (user_singer_codes IDOR prevention, local mass-assignment guard, room locking)
  const savedAcct = process.env.CLOUDFLARE_D1_ACCOUNT_ID;
  const savedDb = process.env.CLOUDFLARE_D1_DATABASE_ID;
  const savedToken = process.env.CLOUDFLARE_D1_API_TOKEN;
  delete process.env.CLOUDFLARE_D1_ACCOUNT_ID;
  delete process.env.CLOUDFLARE_D1_DATABASE_ID;
  delete process.env.CLOUDFLARE_D1_API_TOKEN;

  const dbPath = path.join(process.cwd(), 'data', 'afinapp_db.json');
  const hadDbFile = fs.existsSync(dbPath);
  const prevDbContent = hadDbFile ? fs.readFileSync(dbPath, 'utf-8') : null;

  try {
    const aliceCode = `CLAVE-ALICE-${Date.now()}`;
    const resAlice = await d1Db.getOrClaimUserSingerCode('usr_alice_test', aliceCode);
    assert.equal(resAlice.ok, true);
    if (resAlice.ok) {
      assert.equal(resAlice.code, aliceCode.toUpperCase());
    }

    // Bob cannot steal Alice's bound singer code
    const resBobSteal = await d1Db.getOrClaimUserSingerCode('usr_bob_test', aliceCode);
    assert.equal(resBobSteal.ok, false, 'Bob must not claim Alice singer code');

    // Bob requesting default CLAVE-7782 gets unique derived code instead of shared collision
    const resBobDefault = await d1Db.getOrClaimUserSingerCode('usr_bob_test', 'CLAVE-7782');
    assert.equal(resBobDefault.ok, true);
    if (resBobDefault.ok) {
      assert.notEqual(resBobDefault.code, 'CLAVE-7782');
    }

    // Atomic duel room claim prevents second joiner race
    const roomId = `room_test_${Date.now()}`;
    await d1Db.createDuelRoom({
      room_id: roomId,
      duel_type: 'pitch_duel',
      challenger_code: aliceCode.toUpperCase(),
      opponent_code: resBobDefault.ok ? resBobDefault.code : 'BOB',
      target_note: 'LA4',
      offer_sdp: JSON.stringify({ type: 'offer', sdp: 'v=0' }),
      status: 'waiting',
      created_at: Date.now(),
    });
    const firstClaim = await d1Db.claimDuelRoomAnswer(roomId, resBobDefault.ok ? resBobDefault.code : 'BOB', JSON.stringify({ type: 'answer', sdp: 'v=0' }));
    assert.ok(firstClaim && firstClaim.status === 'connected');
    const secondClaim = await d1Db.claimDuelRoomAnswer(roomId, 'INTRUDER', JSON.stringify({ type: 'answer', sdp: 'v=0' }));
    assert.equal(secondClaim, null, 'Second join claim on connected room must fail atomically');

    // Local updateUser fallback blocks unknown mass-assignment fields
    const created = await userDb.createUser({
      name: 'MassAssign Test',
      email: `mass_${Date.now()}@test.local`,
      access_key: 'CANT-AABBCCDD1122',
      daysDuration: 15,
      role: 'student',
    });
    const updated = await userDb.updateUser(created.id, {
      name: 'Safe Name',
      injectedProp: 'evil',
    } as any);
    assert.ok(updated);
    assert.equal(updated.name, 'Safe Name');
    assert.equal((updated as any).injectedProp, undefined, 'Unlisted property must not persist in local fallback');

    // 8. UTF-8 JWT claims with emojis/accents preserve HMAC binary signature bytes without corruption
    const jwtSecret = 'test_jwt_secret_minimum_32_characters_long_ok';
    const savedJwt = process.env.JWT_SECRET;
    const savedAdmin = process.env.ADMIN_SECRET;
    const savedNodeEnv = process.env.NODE_ENV;
    process.env.JWT_SECRET = jwtSecret;
    process.env.ADMIN_SECRET = 'short7';

    assert.equal(getAdminSecret(), '', 'ADMIN_SECRET shorter than 8 characters must fail closed');
    assert.equal(
      verifyAdminRequest(new NextRequest('http://localhost:9005/api/admin/users', { headers: { 'x-admin-key': 'short7' } })),
      false
    );

    const adminSecret = 'super_secret_admin_2026';
    process.env.ADMIN_SECRET = adminSecret;
    assert.equal(getAdminSecret(), adminSecret);

    // Non-ASCII JWT roundtrip across multiple random claims
    for (let i = 0; i < 6; i++) {
      const tok = await signJwt(
        {
          sub: 'sofia@test.local',
          userId: created.id,
          name: `Sofía Peñaloza 🎤🎶 #${i}`,
          tv: 1,
          exp: Math.floor(Date.now() / 1000) + 3600,
        },
        jwtSecret
      );
      const decoded = await verifyJwt(tok, jwtSecret);
      assert.ok(decoded, 'UTF-8 JWT must verify cleanly regardless of HMAC byte values >= 0x80');
      assert.equal(decoded.name, `Sofía Peñaloza 🎤🎶 #${i}`);
    }

    // 9. requireAdminAuth enforces pre-auth rate limit and failure lockout
    const badReq = () =>
      new NextRequest('http://localhost:9005/api/admin/users', {
        headers: { 'x-admin-key': 'wrong-key', 'x-forwarded-for': '203.0.113.55' },
      });
    for (let i = 0; i < 10; i++) {
      const errRes = await requireAdminAuth(badReq(), { scope: 'test_lockout', maxRequests: 60, windowMs: 60000 });
      assert.equal(errRes?.status, 401);
    }
    const lockedRes = await requireAdminAuth(badReq(), { scope: 'test_lockout', maxRequests: 60, windowMs: 60000 });
    assert.equal(lockedRes?.status, 429, '11th failed ADMIN_SECRET guess must return 429 lockout');

    // 10. Production mode blocks http://localhost CORS
    (process.env as any).NODE_ENV = 'production';
    const prodLocalCors = getCorsHeaders(
      new Request('https://afinapp.academiamusicallaclavepop.workers.dev/api/admin/users', {
        headers: { origin: 'http://localhost:8080' },
      })
    );
    assert.equal(prodLocalCors['Access-Control-Allow-Origin'], undefined, 'Production CORS must reject http://localhost');
    (process.env as any).NODE_ENV = savedNodeEnv;

    // 11. Duplicate email rejection & case-sensitive user_id progress lookup & JSON preservation
    const user2 = await userDb.createUser({
      name: 'Second Student',
      email: `second_${Date.now()}@test.local`,
      access_key: 'CANT-SECOND99',
      daysDuration: 15,
      role: 'student',
    });
    await assert.rejects(
      () => userDb.updateUser(user2.id, { email: created.email }),
      DuplicateEmailError,
      'Updating to an existing email must reject with DuplicateEmailError'
    );

    const casedId = `usr_CaseSensitive_${Date.now()}`;
    const casedUser = await userDb.createUser({
      name: 'Cased Student',
      email: `cased_${Date.now()}@test.local`,
      access_key: 'CANT-CASED111',
      daysDuration: 15,
      role: 'student',
    });
    // Manually test case-preserving user_id on userDb progress + sibling keys merge
    await userDb.saveUserProgress({
      userId: casedUser.id,
      userEmail: casedUser.email,
      xp: 350,
      level: 3,
      streak: 4,
      progressData: JSON.stringify({ note: 'ok' }),
    });
    const fetchedProg = await userDb.getUserProgress(casedUser.id);
    assert.ok(fetchedProg && fetchedProg.xp === 350, 'Case-sensitive user_id progress lookup must match');
    const stillBound = await d1Db.getBoundSingerCode('usr_alice_test');
    assert.equal(stillBound, aliceCode.toUpperCase(), 'userDb writes must not wipe d1Client userSingerCodes');

    const withProg = await userDb.listUsersWithProgress(casedUser.email);
    assert.equal(withProg.length, 1);
    assert.equal(withProg[0].xp, 350);
    assert.equal((withProg[0] as any).progress_data, undefined, 'listUsersWithProgress must omit progress_data blobs');

    // 12. Strict userId session binding (deleted email reuse) + logout & key-rotation token_version revocation
    const deletedJwt = await signJwt(
      { sub: user2.email, userId: 'usr_deleted_previously', tv: 1, exp: Math.floor(Date.now() / 1000) + 3600 },
      jwtSecret
    );
    const deletedSessionUser = await getAuthUser(
      new Request('http://localhost:9005/api/auth/session', { headers: { cookie: `afinapp_session=${deletedJwt}` } })
    );
    assert.equal(deletedSessionUser, null, 'JWT for deleted userId must never match new user reusing email');

    const activeJwt = await signJwt(
      { sub: user2.email, userId: user2.id, tv: 1, exp: Math.floor(Date.now() / 1000) + 3600 },
      jwtSecret
    );
    const logoutRes = await postLogoutRoute(
      new NextRequest('http://localhost:9005/api/auth/logout', { headers: { cookie: `afinapp_session=${activeJwt}` } })
    );
    assert.equal(logoutRes.status, 200);
    const postLogoutUser = await getAuthUser(
      new Request('http://localhost:9005/api/auth/session', { headers: { cookie: `afinapp_session=${activeJwt}` } })
    );
    assert.equal(postLogoutUser, null, 'POST /api/auth/logout must increment token_version and revoke JWT');
    const postLogoutSessionRes = await getSessionRoute(
      new NextRequest('http://localhost:9005/api/auth/session', { headers: { cookie: `afinapp_session=${activeJwt}` } })
    );
    assert.equal(postLogoutSessionRes.status, 401);

    // Key rotation revocation on active session
    const casedJwt = await signJwt(
      { sub: casedUser.email, userId: casedUser.id, tv: 1, exp: Math.floor(Date.now() / 1000) + 3600 },
      jwtSecret
    );
    const patchKeyRes = await patchAdminUserRoute(
      new NextRequest(`http://localhost:9005/api/admin/users/${casedUser.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': adminSecret },
        body: JSON.stringify({ access_key: 'CANT-ROTATED999' }),
      }),
      { params: Promise.resolve({ id: casedUser.id }) }
    );
    assert.equal(patchKeyRes.status, 200);
    const afterRotateUser = await getAuthUser(
      new Request('http://localhost:9005/api/user/progress', { headers: { cookie: `afinapp_session=${casedJwt}` } })
    );
    assert.equal(afterRotateUser, null, 'access_key rotation must revoke existing JWT');

    // Re-issue token with updated tv=2 and verify progress route protections
    const rotatedUserRecord = await userDb.getUserById(casedUser.id);
    const freshCasedJwt = await signJwt(
      {
        sub: casedUser.email,
        userId: casedUser.id,
        tv: rotatedUserRecord?.token_version ?? 2,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      jwtSecret
    );

    const badJsonProgRes = await postProgressRoute(
      new NextRequest('http://localhost:9005/api/user/progress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: `afinapp_session=${freshCasedJwt}` },
        body: '{invalid-json',
      })
    );
    assert.equal(badJsonProgRes.status, 400);

    const negXpProgRes = await postProgressRoute(
      new NextRequest('http://localhost:9005/api/user/progress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: `afinapp_session=${freshCasedJwt}` },
        body: JSON.stringify({ xp: -10, progressData: {} }),
      })
    );
    assert.equal(negXpProgRes.status, 400);

    const privStripProgRes = await postProgressRoute(
      new NextRequest('http://localhost:9005/api/user/progress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: `afinapp_session=${freshCasedJwt}` },
        body: JSON.stringify({
          xp: 500,
          streak: 3,
          progressData: {
            role: 'admin',
            isAdmin: true,
            userStats: { xp: 500, role: 'admin', expiresAt: '2099-01-01', safeFlag: true },
          },
        }),
      })
    );
    assert.equal(privStripProgRes.status, 200);
    const savedCasedProg = await userDb.getUserProgress(casedUser.id);
    const savedCasedObj = JSON.parse(savedCasedProg?.progress_data || '{}');
    assert.equal(savedCasedObj.role, undefined);
    assert.equal(savedCasedObj.userStats?.isAdmin, undefined);
    assert.equal(savedCasedObj.userStats?.role, undefined);
    assert.equal(savedCasedObj.userStats?.expiresAt, undefined);
    assert.equal(savedCasedObj.userStats?.safeFlag, true);

    // 13. Duel room read-only gate & friends/duel atomic claim & real-singer protection
    const openRoomId = `room_open_${Date.now()}`;
    await d1Db.createDuelRoom({
      room_id: openRoomId,
      duel_type: 'pitch_duel',
      challenger_code: aliceCode.toUpperCase(),
      target_note: 'DO4',
      offer_sdp: JSON.stringify({ type: 'offer', sdp: 'v=0' }),
      status: 'waiting',
      created_at: Date.now(),
    });
    const getOpenAsUnbound = await getDuelRoomRoute(
      new Request(`http://localhost:9005/api/duel/room?roomId=${openRoomId}`, {
        headers: { cookie: `afinapp_session=${freshCasedJwt}` },
      })
    );
    assert.equal(getOpenAsUnbound.status, 403, 'GET /api/duel/room must reject non-participant on waiting rooms');
    assert.equal(await d1Db.getBoundSingerCode(casedUser.id), null, 'GET /api/duel/room must stay read-only');

    const badDuelTypeRes = await postDuelRoomRoute(
      new Request('http://localhost:9005/api/duel/room', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: `afinapp_session=${freshCasedJwt}` },
        body: JSON.stringify({
          action: 'create',
          challengerCode: 'CLAVE-7782',
          targetNote: 'DO4',
          duelType: 'invalid_mode',
          offerSdp: JSON.stringify({ type: 'offer', sdp: 'v=0' }),
        }),
      })
    );
    assert.equal(badDuelTypeRes.status, 400);

    // Bind Alice singer + verify roomless real-opponent rejection + TIE + atomic replay block
    await d1Db.upsertSinger({
      code: aliceCode.toUpperCase(),
      name: 'Alice Singer',
      avatar_url: '/avatars/avatar-soprano.svg',
      level: 2,
      level_title: 'Test',
      streak: 1,
      xp_this_week: 900,
      total_xp: 900,
      vocal_range: 'Soprano',
      last_active_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    });
    const forgedRealDuel = await postFriendsDuelRoute(
      new Request('http://localhost:9005/api/friends/duel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: `afinapp_session=${freshCasedJwt}` },
        body: JSON.stringify({
          challengerCode: 'CLAVE-7782',
          opponentCode: aliceCode.toUpperCase(),
          targetNote: 'LA4',
          challengerScore: 95,
          opponentScore: 40,
        }),
      })
    );
    assert.equal(forgedRealDuel.status, 403, 'Roomless duel targeting real human singer must fail 403');

    const localTieDuel = await postFriendsDuelRoute(
      new Request('http://localhost:9005/api/friends/duel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: `afinapp_session=${freshCasedJwt}` },
        body: JSON.stringify({
          challengerCode: 'CLAVE-7782',
          opponentCode: 'LOCAL_P2',
          targetNote: 'LA4',
          challengerScore: 90,
          opponentScore: 90,
          winnerCode: 'tie',
          xpAwarded: 35,
        }),
      })
    );
    assert.equal(localTieDuel.status, 200);

    const atomicFirst = await postFriendsDuelRoute(
      new Request('http://localhost:9005/api/friends/duel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: `afinapp_session=${freshCasedJwt}` },
        body: JSON.stringify({
          challengerCode: aliceCode.toUpperCase(),
          opponentCode: resBobDefault.ok ? resBobDefault.code : 'BOB',
          targetNote: 'LA4',
          challengerScore: 99,
          opponentScore: 80,
          roomId,
        }),
      })
    );
    // Note freshCasedJwt cannot claim Alice's room (403); claim using Alice's own JWT
    assert.equal(atomicFirst.status, 403);
    const aliceUser = await userDb.createUser({
      name: 'Alice',
      email: `alice_${Date.now()}@test.local`,
      access_key: 'CANT-ALICE1',
      daysDuration: 15,
    });
    const aliceJwt = await signJwt(
      { sub: aliceUser.email, userId: aliceUser.id, tv: 1, exp: Math.floor(Date.now() / 1000) + 3600 },
      jwtSecret
    );
    const aliceClaim = await d1Db.getOrClaimUserSingerCode(aliceUser.id, `CLAVE-REAL-${Date.now()}`);
    assert.equal(aliceClaim.ok, true);
    const realAliceCode = aliceClaim.ok ? aliceClaim.code : '';
    const realRoomId = `room_real_${Date.now()}`;
    await d1Db.createDuelRoom({
      room_id: realRoomId,
      duel_type: 'pitch_duel',
      challenger_code: realAliceCode,
      opponent_code: resBobDefault.ok ? resBobDefault.code : 'BOB',
      target_note: 'SOL4',
      offer_sdp: JSON.stringify({ type: 'offer', sdp: 'v=0' }),
      status: 'waiting',
      created_at: Date.now(),
    });
    await d1Db.claimDuelRoomAnswer(realRoomId, resBobDefault.ok ? resBobDefault.code : 'BOB', JSON.stringify({ type: 'answer', sdp: 'v=0' }));
    const aliceFirstWin = await postFriendsDuelRoute(
      new Request('http://localhost:9005/api/friends/duel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: `afinapp_session=${aliceJwt}` },
        body: JSON.stringify({
          challengerCode: realAliceCode,
          opponentCode: resBobDefault.ok ? resBobDefault.code : 'BOB',
          targetNote: 'SOL4',
          challengerScore: 95,
          opponentScore: 80,
          roomId: realRoomId,
        }),
      })
    );
    assert.equal(aliceFirstWin.status, 200);
    const aliceReplayWin = await postFriendsDuelRoute(
      new Request('http://localhost:9005/api/friends/duel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: `afinapp_session=${aliceJwt}` },
        body: JSON.stringify({
          challengerCode: realAliceCode,
          opponentCode: resBobDefault.ok ? resBobDefault.code : 'BOB',
          targetNote: 'SOL4',
          challengerScore: 95,
          opponentScore: 80,
          roomId: realRoomId,
        }),
      })
    );
    assert.equal(aliceReplayWin.status, 403, 'Replaying completed duel roomId must return 403');

    // friends/profile preserves Math.max duel XP and rejects base64 avatar
    const profRes = await postFriendsProfileRoute(
      new Request('http://localhost:9005/api/friends/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: `afinapp_session=${aliceJwt}` },
        body: JSON.stringify({
          code: aliceCode.toUpperCase(),
          avatarUrl: 'data:image/png;base64,iVBORw0KGgo=',
        }),
      })
    );
    // aliceJwt owns realAliceCode, not aliceCode -> 403; now sync with own code
    assert.equal(profRes.status, 403);
    await d1Db.upsertSinger({
      code: realAliceCode,
      name: 'Alice',
      avatar_url: 'https://i.ibb.co/example/avatar.jpg',
      level: 1,
      level_title: 'Principiante',
      streak: 1,
      xp_this_week: 5000,
      total_xp: 5000,
      vocal_range: 'Soprano',
      last_active_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    });
    const ownProfRes = await postFriendsProfileRoute(
      new Request('http://localhost:9005/api/friends/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: `afinapp_session=${aliceJwt}` },
        body: JSON.stringify({
          code: realAliceCode,
          avatarUrl: 'data:image/png;base64,iVBORw0KGgo=',
        }),
      })
    );
    assert.equal(ownProfRes.status, 200);
    const ownProfBody = await ownProfRes.json();
    assert.equal(ownProfBody.singer.xp_this_week, 5000, 'Profile sync must preserve higher existing duel XP');
    assert.equal(ownProfBody.singer.avatar_url, 'https://i.ibb.co/example/avatar.jpg', 'Base64 avatar must not overwrite existing HTTPS avatar');

    // 14. Cascade deletion clears user_singer_codes + singers
    await deleteAdminUserRoute(
      new NextRequest(`http://localhost:9005/api/admin/users/${aliceUser.id}`, {
        method: 'DELETE',
        headers: { 'x-admin-key': adminSecret },
      }),
      { params: Promise.resolve({ id: aliceUser.id }) }
    );
    assert.equal(await d1Db.getBoundSingerCode(aliceUser.id), null, 'deleteUser must delete user_singer_codes');
    assert.equal(await d1Db.getSinger(realAliceCode), null, 'deleteUser must delete mapped singer row');

    // 15. Upload SVG/malformed base64 + Backup prod local-JSON block + Gated search auth
    const savedImgbb = process.env.IMGBB_API_KEY;
    process.env.IMGBB_API_KEY = 'dummy_imgbb_key';
    const badSvgUpload = await postUploadAvatarRoute(
      new NextRequest('http://localhost:9005/api/upload/avatar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: `afinapp_session=${freshCasedJwt}` },
        body: JSON.stringify({ image: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }),
      })
    );
    assert.equal(badSvgUpload.status, 400);
    if (savedImgbb !== undefined) process.env.IMGBB_API_KEY = savedImgbb;
    else delete process.env.IMGBB_API_KEY;

    (process.env as any).NODE_ENV = 'production';
    const prodBackupGet = await getAdminBackupRoute(
      new NextRequest('http://localhost:9005/api/admin/backup', { headers: { 'x-admin-key': adminSecret } })
    );
    assert.equal(prodBackupGet.status, 503);
    const prodBackupPost = await postAdminBackupRoute(
      new NextRequest('http://localhost:9005/api/admin/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': adminSecret },
        body: JSON.stringify({ users: [] }),
      })
    );
    assert.equal(prodBackupPost.status, 503);
    (process.env as any).NODE_ENV = savedNodeEnv;

    const oversizedBackup = await postAdminBackupRoute(
      new NextRequest('http://localhost:9005/api/admin/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': adminSecret },
        body: 'x'.repeat(20 * 1024 * 1024 + 10),
      })
    );
    assert.equal(oversizedBackup.status, 413);

    const tooManyBackup = await postAdminBackupRoute(
      new NextRequest('http://localhost:9005/api/admin/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': adminSecret },
        body: JSON.stringify({ users: new Array(10001).fill({ id: 'u' }) }),
      })
    );
    assert.equal(tooManyBackup.status, 400);

    const unauthYt = await getYtSearchRoute(new Request('http://localhost:9005/api/yt-search?q=test'));
    assert.equal(unauthYt.status, 401);
    const unauthYtAudio = await getYtAudioRoute(new Request('http://localhost:9005/api/yt-audio?videoId=kJQP7kiw5Fk'));
    assert.equal(unauthYtAudio.status, 401);
    const scopedAudioToken = await signYtAudioToken('usr_test_stream', 'kJQP7kiw5Fk');
    assert.ok(scopedAudioToken, 'signed yt audio token must be created');
    assert.ok(await verifyYtAudioToken(scopedAudioToken, 'kJQP7kiw5Fk'));
    assert.equal(await verifyYtAudioToken(scopedAudioToken, 'dQw4w9WgXcQ'), null);
    const wrongVideoAudioRes = await getYtAudioRoute(
      new Request(`http://localhost:9005/api/yt-audio?videoId=dQw4w9WgXcQ&st=${scopedAudioToken}`)
    );
    assert.equal(wrongVideoAudioRes.status, 401);
    const mintWithStreamTokenRes = await getYtAudioRoute(
      new Request(`http://localhost:9005/api/yt-audio?videoId=kJQP7kiw5Fk&mode=token&st=${scopedAudioToken}`)
    );
    assert.equal(mintWithStreamTokenRes.status, 401);
    const unauthLyrics = await getLyricsRoute(new Request('http://localhost:9005/api/lyrics?q=test'));
    assert.equal(unauthLyrics.status, 401);
    const unauthTop = await getTopTracksRoute(new Request('http://localhost:9005/api/top-tracks'));
    assert.equal(unauthTop.status, 401);

    // 16. Portal parity and hardening static assertions
    const pubAdminPath = path.join(process.cwd(), 'public', 'admin.html');
    const rootAdminPath = path.join(process.cwd(), 'admin.html');
    if (fs.existsSync(pubAdminPath) && fs.existsSync(rootAdminPath)) {
      const pubHtml = fs.readFileSync(pubAdminPath, 'utf-8');
      const rootHtml = fs.readFileSync(rootAdminPath, 'utf-8');
      assert.equal(
        crypto.createHash('sha256').update(pubHtml).digest('hex'),
        crypto.createHash('sha256').update(rootHtml).digest('hex'),
        'public/admin.html and root admin.html must stay byte-identical'
      );
      assert.ok(pubHtml.includes('isAllowedApiBase'));
      assert.ok(pubHtml.includes('window.crypto.getRandomValues'));
      assert.ok(pubHtml.includes('${escapeHtml(daysText)}'));
      assert.ok(pubHtml.includes('${escapeHtml(xpText)}'));
      assert.equal(pubHtml.includes('Math.random()'), false);
    }

    if (savedJwt !== undefined) process.env.JWT_SECRET = savedJwt;
    else delete process.env.JWT_SECRET;
    if (savedAdmin !== undefined) process.env.ADMIN_SECRET = savedAdmin;
    else delete process.env.ADMIN_SECRET;
    assert.ok(casedId);
  } finally {
    if (prevDbContent !== null) {
      fs.writeFileSync(dbPath, prevDbContent, 'utf-8');
    } else if (fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
    }
    if (savedAcct !== undefined) process.env.CLOUDFLARE_D1_ACCOUNT_ID = savedAcct;
    if (savedDb !== undefined) process.env.CLOUDFLARE_D1_DATABASE_ID = savedDb;
    if (savedToken !== undefined) process.env.CLOUDFLARE_D1_API_TOKEN = savedToken;
  }
}

runIntegrationSecurityAssertions()
  .then(() => {
    console.log('ALL securityAndAuth and levelHelper tests passed successfully!');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
