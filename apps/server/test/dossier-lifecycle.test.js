import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationUrl=new URL('../migrations/030_dossier_lifecycle.sql',import.meta.url);
const serverUrl=new URL('../src/app.js',import.meta.url);
const publicUrl=new URL('../public/app.js',import.meta.url);
const stylesUrl=new URL('../public/styles.css',import.meta.url);

test('dossier lifecycle schema defines statuses, transitions and immutable history',async()=>{
  const migration=await readFile(migrationUrl,'utf8');
  assert.match(migration,/ALTER TABLE dossiers MODIFY status VARCHAR\(40\)/);
  assert.match(migration,/CREATE TABLE IF NOT EXISTS dossier_statuses/);
  assert.match(migration,/UNIQUE dossier_statuses_one_initial_uq \(instance_id,initial_marker\)/);
  assert.match(migration,/CREATE TABLE IF NOT EXISTS dossier_status_transitions/);
  assert.match(migration,/requires_note BOOLEAN NOT NULL DEFAULT FALSE/);
  assert.match(migration,/CREATE TABLE IF NOT EXISTS dossier_status_history/);
  assert.match(migration,/Existing dossier imported into lifecycle history/);
});

test('dossier status changes are transaction locked and limited to configured transitions',async()=>{
  const server=await readFile(serverUrl,'utf8');
  assert.match(server,/app\.post\('\/api\/dossiers\/:id\/status'/);
  assert.match(server,/SELECT id,status FROM dossiers[\s\S]+FOR UPDATE/);
  assert.match(server,/JOIN dossier_status_transitions t ON t\.from_status_id=source\.id/);
  assert.match(server,/target\.active=TRUE/);
  assert.match(server,/A note is required for this lifecycle transition/);
  assert.match(server,/closed_at=CASE WHEN \?=TRUE THEN COALESCE\(closed_at,CURDATE\(\)\) ELSE NULL END/);
  assert.match(server,/INSERT INTO dossier_status_history/);
});

test('new dossiers use the configured initial status and new instances receive defaults',async()=>{
  const server=await readFile(serverUrl,'utf8');
  assert.match(server,/initial_marker=1 AND active=TRUE FOR UPDATE/);
  assert.match(server,/initialStatus=initialStatuses\[0\]\.statusKey/);
  assert.match(server,/await defaultDossierLifecycle\(connection,id\)/);
  assert.match(server,/\['open','on_hold'\]/);
});

test('dossier UI exposes lifecycle administration, controlled transitions and history',async()=>{
  const[script,styles]=await Promise.all([readFile(publicUrl,'utf8'),readFile(stylesUrl,'utf8')]);
  assert.match(script,/id:'dossier-lifecycle'/);
  assert.match(script,/data-action="edit-dossier-transitions"/);
  assert.match(script,/if \(name === 'change-dossier-status'\)/);
  assert.match(script,/\/api\/dossiers\/\$\{encodeURIComponent\(id\)\}\/status/);
  assert.match(script,/Lifecycle history/);
  assert.match(script,/class="lifecycle-entry"/);
  assert.match(script,/class="lifecycle-note"/);
  assert.match(styles,/\.lifecycle-history article \{[^}]*min-width:0[^}]*padding:/s);
  assert.doesNotMatch(styles,/\.lifecycle-history article \{[^}]*grid-template-columns:16px/s);
  assert.match(script,/Use “Change status” to follow the configured lifecycle/);
  const editStart=script.indexOf("if (name === 'edit-dossier')");
  const editBlock=script.slice(editStart,editStart+3500);
  assert.doesNotMatch(editBlock,/name:'status'/);
  assert.doesNotMatch(editBlock,/name:'closedAt'/);
});
