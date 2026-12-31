import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationUrl=new URL('../migrations/032_dossier_tasks.sql',import.meta.url);
const serverUrl=new URL('../src/app.js',import.meta.url);
const publicUrl=new URL('../public/app.js',import.meta.url);

test('dossier task schema stores checklist state, ownership and deadlines',async()=>{
  const migration=await readFile(migrationUrl,'utf8');
  assert.match(migration,/CREATE TABLE IF NOT EXISTS dossier_tasks/);
  assert.match(migration,/priority ENUM\('low','normal','high','urgent'\)/);
  assert.match(migration,/assigned_to CHAR\(36\) NULL/);
  assert.match(migration,/completed_at TIMESTAMP\(6\) NULL/);
  assert.match(migration,/FOREIGN KEY \(dossier_id\) REFERENCES dossiers\(id\) ON DELETE CASCADE/);
  assert.match(migration,/dossier_tasks_checklist_idx \(dossier_id,completed,sort_order,due_on\)/);
});

test('task CRUD, completion and assignees retain dossier and instance boundaries',async()=>{
  const server=await readFile(serverUrl,'utf8');
  assert.match(server,/app\.get\('\/api\/dossiers\/:id\/tasks'/);
  assert.match(server,/app\.post\('\/api\/dossiers\/:id\/tasks'/);
  assert.match(server,/app\.patch\('\/api\/dossiers\/:id\/tasks\/:taskId'/);
  assert.match(server,/app\.post\('\/api\/dossiers\/:id\/tasks\/:taskId\/complete'/);
  assert.match(server,/app\.delete\('\/api\/dossiers\/:id\/tasks\/:taskId'/);
  assert.match(server,/await requireDossierAccess\(request\.params\.id,request\.user\)/);
  assert.match(server,/instance_members im JOIN users u[\s\S]+im\.instance_id=\? AND u\.id=\? AND u\.active=TRUE/);
  assert.match(server,/completed_at=IF\(\?=TRUE,CURRENT_TIMESTAMP\(6\),NULL\)/);
  assert.match(server,/dossier_task\.completed/);
});

test('dossier task checklist has its own tab and complete, edit and delete controls',async()=>{
  const script=await readFile(publicUrl,'utf8');
  assert.match(script,/id:'tasks', label:'Tasks'/);
  assert.match(script,/Task checklist/);
  assert.match(script,/data-action="toggle-dossier-task"/);
  assert.match(script,/if\(name==='new-dossier-task'\)/);
  assert.match(script,/if\(name==='edit-dossier-task'\)/);
  assert.match(script,/if\(name==='delete-dossier-task'\)/);
  assert.match(script,/Completed tasks/);
});
