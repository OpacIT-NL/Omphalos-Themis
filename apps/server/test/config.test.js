import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';

test('configuration accepts a MariaDB URL', () => {
  const before = { ...process.env };
  try {
    process.env.DATABASE_URL = 'mariadb://user:pass@localhost/domino';
    process.env.DOMINO_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
    assert.equal(loadConfig().databaseUrl.startsWith('mariadb:'), true);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
    Object.assign(process.env, before);
  }
});

