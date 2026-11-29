import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
import { encrypt, decrypt } from '../src/lib/crypto.js';

test('round-trips text', () => {
  assert.equal(decrypt(encrypt('shpat_123')), 'shpat_123');
});
test('same input encrypts differently each time', () => {
  assert.notEqual(encrypt('x'), encrypt('x'));
});
test('tampered ciphertext throws', () => {
  const t = encrypt('secret-value');
  const parts = t.split(':');
  const c = parts[3];
  parts[3] = (c[0] === 'A' ? 'B' : 'A') + c.slice(1);
  assert.throws(() => decrypt(parts.join(':')));
});
test('wrong key length throws', () => {
  assert.throws(() => encrypt('x', Buffer.alloc(16)), /SECRET_KEY must be 32 bytes base64/);
});
