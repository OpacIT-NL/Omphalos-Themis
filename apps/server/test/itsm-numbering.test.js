import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { formatItsmRecordNumber, itsmNumberPeriod, itsmNumberPrefix } from '../src/itsm-numbering.js';

test('ITSM card prefixes match the original naming scheme and requested UBM names', () => {
  assert.equal(itsmNumberPrefix('incident'), 'I');
  assert.equal(itsmNumberPrefix('change'), 'W');
  assert.equal(itsmNumberPrefix('change_activity'), 'WA');
  assert.equal(itsmNumberPrefix('problem'), 'P');
  assert.equal(itsmNumberPrefix('event'), 'E');
  assert.equal(itsmNumberPrefix('ubm', { itemType:'initiative' }), 'INI');
  assert.equal(itsmNumberPrefix('ubm', { itemType:'epic' }), 'EPI');
  assert.equal(itsmNumberPrefix('ubm', { itemType:'feature' }), 'FEA');
  assert.equal(itsmNumberPrefix('ubm', { itemType:'story' }), 'STO');
  assert.equal(itsmNumberPrefix('ubm', { itemType:'subtask' }), 'TSK');
});

test('ITSM numbers contain YYMM and a four-digit monthly sequence', () => {
  const period = itsmNumberPeriod(new Date(2026, 11, 28, 12, 0, 0));
  assert.equal(period, '2612');
  assert.equal(formatItsmRecordNumber('I', period, 1), 'I2612 0001');
  assert.equal(formatItsmRecordNumber('W', period, 12), 'W2612 0012');
  assert.equal(formatItsmRecordNumber('WA', period, 9999), 'WA2612 9999');
  assert.equal(formatItsmRecordNumber('STO', period, 42), 'STO2612 0042');
});

test('database allocation uses a per-instance locked sequence', async () => {
  const [server, migration] = await Promise.all([
    readFile(new URL('../src/app.js', import.meta.url), 'utf8'),
    readFile(new URL('../migrations/026_itsm_number_sequences.sql', import.meta.url), 'utf8')
  ]);
  assert.match(migration, /PRIMARY KEY \(instance_id, prefix, `period`\)/);
  assert.match(server, /FROM itsm_number_sequences WHERE instance_id=\? AND prefix=\? AND `period`=\? FOR UPDATE/);
  assert.match(server, /await itsmRecordNumber\(p\.instanceId,type,resolved\.fields\)/);
  assert.match(server, /await itsmRecordNumber\(request\.user\.instanceId,type,resolved\.fields\)/);
  assert.doesNotMatch(server, /Date\.now\(\)\.toString\(36\)/);
});
