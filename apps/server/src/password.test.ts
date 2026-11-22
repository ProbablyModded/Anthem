import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hashPassword, verifyPassword } from './password.js';

describe('passwords', () => {
  it('hashes and verifies a password', () => {
    const hash = hashPassword('a long enough password');
    assert.ok(!hash.includes('a long enough password'));
    assert.equal(verifyPassword('a long enough password', hash), true);
    assert.equal(verifyPassword('wrong password', hash), false);
  });

  it('rejects malformed stored hashes', () => {
    assert.equal(verifyPassword('anything', 'not-a-hash'), false);
  });
});
