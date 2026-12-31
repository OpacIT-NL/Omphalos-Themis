import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationUrl=new URL('../migrations/033_client_types.sql',import.meta.url);
const serverUrl=new URL('../src/app.js',import.meta.url);
const publicUrl=new URL('../public/app.js',import.meta.url);
const itsmUrl=new URL('../public/itsm-full.js',import.meta.url);

test('client types preserve existing companies and allow one automatic person contact',async()=>{
  const migration=await readFile(migrationUrl,'utf8');
  assert.match(migration,/client_type ENUM\('company','natural_person'\) NOT NULL DEFAULT 'company'/);
  assert.match(migration,/natural_person_marker TINYINT NULL/);
  assert.match(migration,/UNIQUE client_contacts_one_natural_person_uq \(client_id,natural_person_marker\)/);
});

test('natural-person clients create and synchronize their protected contact',async()=>{
  const server=await readFile(serverUrl,'utf8');
  assert.match(server,/Choose whether the client is a company or a natural person/);
  assert.match(server,/if\(type==='natural_person'\)await connection\.execute\('INSERT INTO client_contacts/);
  assert.match(server,/natural_person_marker,preferred_language,created_by/);
  assert.match(server,/UPDATE client_contacts SET name=\?,email=\?,phone=\?,notes=\?,primary_marker=1 WHERE client_id=\? AND natural_person_marker=1/);
  assert.match(server,/A natural person is already its own contact\. Additional contacts cannot be added\./);
  assert.match(server,/Edit this natural person through the client card\./);
});

test('Themis requires the type and suppresses subordinate contact controls for people',async()=>{
  const script=await readFile(publicUrl,'utf8');
  assert.match(script,/name:'clientType',label:'Client type'/);
  assert.match(script,/Choose company or natural person/);
  assert.match(script,/const naturalPerson = client\.clientType === 'natural_person'/);
  assert.match(script,/naturalPerson \? '' : `<button class="primary" data-action="new-contact"/);
  assert.match(script,/contact\.representsClient \? '<span class="muted">Edit client card<\/span>'/);
});

test('ITSM exposes and automatically links the natural-person contact',async()=>{
  const server=await readFile(serverUrl,'utf8');
  const script=await readFile(itsmUrl,'utf8');
  assert.match(server,/client_type AS clientType FROM clients WHERE instance_id/);
  assert.match(server,/natural_person_marker=1\) AS representsClient/);
  assert.match(server,/const resolveNaturalPersonContact = async/);
  assert.match(server,/contactId = await resolveNaturalPersonContact\(clientId,contactId,request\.user\)/);
  assert.match(script,/x\.clientType==='natural_person'/);
  assert.match(script,/x\.representsClient/);
  assert.match(script,/state\.clients\.filter\(x=>x\.clientType!=='natural_person'\)/);
});
