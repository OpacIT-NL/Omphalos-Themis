import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { dossierNumberPeriod, formatDossierNumber } from '../src/dossier-numbering.js';

test('dossier numbers use opening year, month and a four-digit sequence', () => {
  assert.equal(dossierNumberPeriod('2026-12-28'),'2026.12');
  assert.equal(dossierNumberPeriod(new Date('2027-01-01T00:00:00Z')),'2027.01');
  assert.equal(formatDossierNumber('2026.12',1),'2026.12.0001');
  assert.equal(formatDossierNumber('2026.12',9999),'2026.12.9999');
  assert.throws(()=>formatDossierNumber('2026.12',10000),/Invalid dossier number/);
});

test('dossier number allocation is instance-scoped and transaction locked', async () => {
  const [migration,server]=await Promise.all([
    readFile(new URL('../migrations/028_dossier_number_sequences.sql',import.meta.url),'utf8'),
    readFile(new URL('../src/app.js',import.meta.url),'utf8')
  ]);
  assert.match(migration,/PRIMARY KEY \(instance_id,`period`\)/);
  assert.match(migration,/MAX\(CAST\(RIGHT\(reference,4\) AS UNSIGNED\)\)/);
  assert.match(server,/FROM dossier_number_sequences WHERE instance_id=\? AND `period`=\? FOR UPDATE/);
  assert.match(server,/reference=await nextDossierReference\(connection,request\.user\.instanceId,openedAt\)/);
  assert.match(server,/return \{ id,reference \}/);
});

test('new dossier form no longer asks for a manual reference', async () => {
  const script=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const start=script.indexOf("if (name === 'new-dossier')");
  const form=script.slice(start,start+2500);
  assert.match(form,/number is assigned automatically/);
  assert.doesNotMatch(form,/name:'reference'/);
  assert.match(script,/Dossier number<input[^>]+readonly/);
});
