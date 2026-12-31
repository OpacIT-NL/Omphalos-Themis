import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationUrl=new URL('../migrations/029_sub_dossiers.sql',import.meta.url);
const serverUrl=new URL('../src/app.js',import.meta.url);
const publicUrl=new URL('../public/app.js',import.meta.url);

test('sub-dossier schema stores a constrained parent and sibling number',async()=>{
  const migration=await readFile(migrationUrl,'utf8');
  assert.match(migration,/parent_dossier_id CHAR\(36\)/);
  assert.match(migration,/REFERENCES dossiers\(id\) ON DELETE RESTRICT/);
  assert.match(migration,/UNIQUE dossiers_parent_sub_number_uq \(parent_dossier_id,sub_dossier_number\)/);
  assert.match(migration,/BETWEEN 1 AND 99/);
});

test('sub-dossier allocation locks its root and stops at suffix 99',async()=>{
  const server=await readFile(serverUrl,'utf8');
  assert.match(server,/parent_dossier_id AS parentDossierId[\s\S]+FOR UPDATE/);
  assert.match(server,/MAX\(sub_dossier_number\)/);
  assert.match(server,/subDossierNumber>99/);
  assert.match(server,/Sub-dossiers cannot contain another level/);
  assert.match(server,/String\(subDossierNumber\)\.padStart\(2,'0'\)/);
});

test('dossier workspace can create and navigate parent and child dossiers',async()=>{
  const script=await readFile(publicUrl,'utf8');
  assert.match(script,/data-action="new-sub-dossier"/);
  assert.match(script,/if \(name === 'new-sub-dossier'\)/);
  assert.match(script,/parentDossierId:id/);
  assert.match(script,/Sub-dossier of/);
  assert.match(script,/Parent dossier/);
});
