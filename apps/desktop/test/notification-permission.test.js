import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const mainUrl = new URL('../src/main.js', import.meta.url);

test('desktop grants notifications only to the configured Themis origin', async () => {
  const source = await readFile(mainUrl, 'utf8');
  assert.match(source, /permission !== 'notifications'/);
  assert.match(source, /new URL\(requestingUrl \|\| webContents\.getURL\(\)\)\.origin === allowedOrigin/);
  assert.match(source, /setPermissionCheckHandler/);
  assert.match(source, /setPermissionRequestHandler/);
});
