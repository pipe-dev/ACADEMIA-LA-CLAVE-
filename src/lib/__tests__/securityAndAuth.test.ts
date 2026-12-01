import assert from 'node:assert/strict';
import { timingSafeEqualString, sanitizeEmail } from '../securityService';
import { computeUserEffectiveStatus, UserRecord } from '../userDb';
import { getLevelProgress } from '../../utils/levelHelper';
import { getCorsHeaders } from '../adminAuth';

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

console.log('ALL securityAndAuth and levelHelper tests passed successfully!');
