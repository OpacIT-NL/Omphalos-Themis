import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { decryptSecret, encryptSecret, hashPassword, normalizeUsername, verifyPassword } from '../src/security.js';

test('password hashes verify without storing the password', async () => {
  const password = 'correct horse battery staple';
  const encoded = await hashPassword(password);
  assert.equal(encoded.includes(password), false);
  assert.equal(await verifyPassword(encoded, password), true);
  assert.equal(await verifyPassword(encoded, `${password}!`), false);
});

test('mail secrets are bound to account and field', () => {
  const key = crypto.randomBytes(32);
  const encrypted = encryptSecret(key, 'account-a', 'password', 'secret');
  assert.equal(decryptSecret(key, 'account-a', 'password', encrypted), 'secret');
  assert.throws(() => decryptSecret(key, 'account-b', 'password', encrypted));
});

test('usernames are normalized and constrained', () => {
  assert.equal(normalizeUsername('  Alice.Example  '), 'alice.example');
  assert.throws(() => normalizeUsername('x'));
});

