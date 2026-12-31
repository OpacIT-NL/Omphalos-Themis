import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationUrl=new URL('../migrations/031_dossier_parties.sql',import.meta.url);
const serverUrl=new URL('../src/app.js',import.meta.url);
const publicUrl=new URL('../public/app.js',import.meta.url);

test('dossier parties use instance roles and existing CRM contacts',async()=>{
  const migration=await readFile(migrationUrl,'utf8');
  assert.match(migration,/CREATE TABLE IF NOT EXISTS dossier_party_roles/);
  assert.match(migration,/FOREIGN KEY \(instance_id\) REFERENCES instances\(id\) ON DELETE CASCADE/);
  assert.match(migration,/CREATE TABLE IF NOT EXISTS dossier_parties/);
  assert.match(migration,/FOREIGN KEY \(contact_id\) REFERENCES client_contacts\(id\) ON DELETE RESTRICT/);
  assert.match(migration,/UNIQUE dossier_parties_contact_uq \(dossier_id,contact_id\)/);
  assert.match(migration,/SELECT UUID\(\),id,'Other party'/);
});

test('party APIs enforce dossier access and instance-scoped contacts and roles',async()=>{
  const server=await readFile(serverUrl,'utf8');
  assert.match(server,/app\.get\('\/api\/dossier-party-roles'/);
  assert.match(server,/app\.get\('\/api\/contact-directory'/);
  assert.match(server,/app\.post\('\/api\/dossiers\/:id\/parties'/);
  assert.match(server,/await requireDossierAccess\(request\.params\.id,request\.user\)/);
  assert.match(server,/JOIN clients c ON c\.id=cc\.client_id WHERE cc\.id=\? AND c\.instance_id=\?/);
  assert.match(server,/dossier_party_roles WHERE id=\? AND instance_id=\? AND active=TRUE/);
  assert.match(server,/app\.delete\('\/api\/dossiers\/:id\/parties\/:partyId'/);
  assert.match(server,/await defaultDossierPartyRoles\(connection,id\)/);
});

test('dossier overview and settings manage linked people and customizable roles',async()=>{
  const script=await readFile(publicUrl,'utf8');
  assert.match(script,/People and other parties/);
  assert.match(script,/data-action="add-dossier-party"/);
  assert.match(script,/if \(name === 'add-dossier-party'\)/);
  assert.match(script,/if \(name === 'edit-dossier-party'\)/);
  assert.match(script,/if \(name === 'remove-dossier-party'\)/);
  assert.match(script,/id:'dossier-parties', label:'Dossier party roles'/);
  assert.match(script,/new-dossier-party-role/);
  assert.match(script,/edit-dossier-party-role/);
});
