import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const serverUrl=new URL('../src/app.js',import.meta.url);
const mailUrl=new URL('../src/mail.js',import.meta.url);
const publicUrl=new URL('../public/app.js',import.meta.url);

test('dossier e-mail folders are created explicitly from the dossier',async()=>{
  const[server,script]=await Promise.all([readFile(serverUrl,'utf8'),readFile(publicUrl,'utf8')]);
  assert.match(server,/app\.post\('\/api\/dossiers\/:id\/mail-folders'/);
  assert.match(server,/await requireDossierAccess\(request\.params\.id,request\.user\)/);
  assert.match(server,/mail\.createDossierFolder\(account,rootPath,dossier\)/);
  assert.match(script,/data-action="create-dossier-email-folder"/);
  assert.match(script,/>Create email folder<\/button>/);
  assert.match(script,/No folders are created for other dossiers\./);
});

test('routine dossier writes do not trigger mailbox folder creation',async()=>{
  const server=await readFile(serverUrl,'utf8');
  assert.doesNotMatch(server,/Automatic dossier folder synchronization failed/);
  assert.doesNotMatch(server,/Dossier folder synchronization after access change failed/);
});

test('background dossier-root synchronization maintains explicit mappings only',async()=>{
  const mail=await readFile(mailUrl,'utf8');
  const start=mail.indexOf('async function syncDossierRoot');
  const end=mail.indexOf('async function createDossierFolder',start);
  const synchronizer=mail.slice(start,end);
  assert.match(synchronizer,/FROM dossier_mail_folders df JOIN dossiers d/);
  assert.doesNotMatch(synchronizer,/FROM dossiers d\s+WHERE/);
  assert.doesNotMatch(synchronizer,/INSERT INTO dossier_mail_folders/);
});
