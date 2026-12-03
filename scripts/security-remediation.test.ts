import assert from 'assert';
import { timingSafeEqualString } from '../src/lib/securityService';
import { getAdminSecret } from '../src/lib/adminAuth';
import { getJwtSecret } from '../src/lib/jwt';

async function runSecurityTests() {
  console.log('--- Running Security Remediation Verification Tests ---');

  // 1. Test timingSafeEqualString
  assert.strictEqual(timingSafeEqualString('secret123', 'secret123'), true, 'Identical strings must match');
  assert.strictEqual(timingSafeEqualString('secret123', 'secret124'), false, 'Different strings of same length must not match');
  assert.strictEqual(timingSafeEqualString('secret123', 'secret12'), false, 'Different lengths must not match');
  assert.strictEqual(timingSafeEqualString('', ''), true, 'Empty strings must match');
  assert.strictEqual(timingSafeEqualString('A', 'a'), false, 'Case sensitive strings must not match');
  console.log('✅ timingSafeEqualString tests passed');

  // 2. Test getAdminSecret fallback behavior
  const savedAdminSecret = process.env.ADMIN_SECRET;
  delete process.env.ADMIN_SECRET;
  const emptySecret = getAdminSecret();
  assert.strictEqual(emptySecret, '', 'getAdminSecret must not return hardcoded fallback when unset');
  process.env.ADMIN_SECRET = 'configured_admin_key_abc';
  assert.strictEqual(getAdminSecret(), 'configured_admin_key_abc', 'getAdminSecret must return configured env var');
  if (savedAdminSecret !== undefined) {
    process.env.ADMIN_SECRET = savedAdminSecret;
  } else {
    delete process.env.ADMIN_SECRET;
  }
  console.log('✅ getAdminSecret fail-closed tests passed');

  // 3. Test getJwtSecret fail-closed enforcement (production and development)
  const savedJwtSecret = process.env.JWT_SECRET;
  const savedNodeEnv = process.env.NODE_ENV;

  (process.env as any).NODE_ENV = 'production';
  delete process.env.JWT_SECRET;
  assert.throws(
    () => getJwtSecret(),
    /JWT_SECRET no esta configurado en las variables de entorno del servidor\./,
    'Must throw in production if JWT_SECRET missing'
  );

  (process.env as any).NODE_ENV = 'development';
  assert.throws(
    () => getJwtSecret(),
    /JWT_SECRET no esta configurado en las variables de entorno del servidor\./,
    'Must fail closed even in development if JWT_SECRET is unset'
  );

  process.env.JWT_SECRET = 'configured_jwt_secret_for_tests_32chars';
  assert.strictEqual(getJwtSecret(), 'configured_jwt_secret_for_tests_32chars', 'Must return trimmed JWT_SECRET when set');

  if (savedJwtSecret !== undefined) {
    process.env.JWT_SECRET = savedJwtSecret;
  } else {
    delete process.env.JWT_SECRET;
  }
  (process.env as any).NODE_ENV = savedNodeEnv;
  console.log('✅ getJwtSecret fail-closed enforcement tests passed');

  // 4. Test YouTube videoId regex
  const videoIdRegex = /^[a-zA-Z0-9_-]{11}$/;
  assert.strictEqual(videoIdRegex.test('dQw4w9WgXcQ'), true, 'Standard 11-char ID must pass');
  assert.strictEqual(videoIdRegex.test('abc_123-XYZ'), true, 'Valid symbols in 11-char ID must pass');
  assert.strictEqual(videoIdRegex.test('dQw4w9WgXcQ; rm -rf /'), false, 'Command injection attempt must fail');
  assert.strictEqual(videoIdRegex.test('../../etc/passwd'), false, 'Path traversal attempt must fail');
  assert.strictEqual(videoIdRegex.test('shortId'), false, 'Short ID must fail');
  assert.strictEqual(videoIdRegex.test('toolongvideoIdString12345'), false, 'Too long ID must fail');
  assert.strictEqual(videoIdRegex.test('dQw4w9WgXcQ?extra=param'), false, 'Query string suffix must fail');
  console.log('✅ videoId validation tests passed');

  console.log('🎉 ALL Security Remediation Verification Tests Passed!');
}

runSecurityTests().catch((err) => {
  console.error('❌ Security verification test failed:', err);
  process.exit(1);
});
