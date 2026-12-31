import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyDatabaseConnection } from '../src/db.js';

test('database verification requires a negotiated cipher when TLS is enabled', async () => {
  const db = { query: async () => [[{ Variable_name: 'Ssl_cipher', Value: '' }]] };
  await assert.rejects(() => verifyDatabaseConnection(db, { databaseTls: {} }), /did not negotiate/);
});

test('database verification returns the negotiated TLS cipher', async () => {
  const db = { query: async () => [[{ Variable_name: 'Ssl_cipher', Value: 'TLS_AES_256_GCM_SHA384' }]] };
  assert.equal(await verifyDatabaseConnection(db, { databaseTls: {} }), 'TLS_AES_256_GCM_SHA384');
});
