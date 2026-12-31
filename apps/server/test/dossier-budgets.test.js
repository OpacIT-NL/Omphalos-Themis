import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationUrl=new URL('../migrations/034_dossier_budgets.sql',import.meta.url);
const serverUrl=new URL('../src/app.js',import.meta.url);
const publicUrl=new URL('../public/app.js',import.meta.url);
const reportingUrl=new URL('../src/reporting.js',import.meta.url);

test('dossier budget schema stores limits, rates and planned versus actual cost lines',async()=>{
  const migration=await readFile(migrationUrl,'utf8');
  assert.match(migration,/CREATE TABLE IF NOT EXISTS dossier_budgets/);
  assert.match(migration,/total_amount DECIMAL\(15,2\)/);
  assert.match(migration,/time_budget_minutes INT UNSIGNED/);
  assert.match(migration,/hourly_rate DECIMAL\(15,2\)/);
  assert.match(migration,/CREATE TABLE IF NOT EXISTS dossier_budget_lines/);
  assert.match(migration,/budgeted_amount DECIMAL\(15,2\)/);
  assert.match(migration,/actual_amount DECIMAL\(15,2\)/);
  assert.match(migration,/FOREIGN KEY \(dossier_id\) REFERENCES dossiers\(id\) ON DELETE CASCADE/);
});

test('budget APIs enforce dossier access and calculate time and cost actuals',async()=>{
  const server=await readFile(serverUrl,'utf8');
  assert.match(server,/app\.get\('\/api\/dossiers\/:id\/budget'/);
  assert.match(server,/app\.put\('\/api\/dossiers\/:id\/budget'/);
  assert.match(server,/app\.post\('\/api\/dossiers\/:id\/budget-lines'/);
  assert.match(server,/app\.patch\('\/api\/dossiers\/:id\/budget-lines\/:lineId'/);
  assert.match(server,/app\.delete\('\/api\/dossiers\/:id\/budget-lines\/:lineId'/);
  assert.match(server,/await requireDossierAccess\(request\.params\.id,request\.user\)/);
  assert.match(server,/TIMESTAMPDIFF\(SECOND,started_at,UTC_TIMESTAMP\(6\)\)/);
  assert.match(server,/billableTimeCost/);
  assert.match(server,/dossier_budget_line\.deleted/);
});

test('dossier workspace has a responsive budget tab and editing controls',async()=>{
  const script=await readFile(publicUrl,'utf8');
  assert.match(script,/id:'budget', label:'Budget'/);
  assert.match(script,/Dossier budget/);
  assert.match(script,/Financial usage/);
  assert.match(script,/data-action="edit-dossier-budget"/);
  assert.match(script,/data-action="new-budget-line"/);
  assert.match(script,/if\(name==='edit-budget-line'\)/);
  assert.match(script,/if\(name==='delete-budget-line'\)/);
});

test('budget data is available to the customizable report builder',async()=>{
  const reporting=await readFile(reportingUrl,'utf8');
  assert.match(reporting,/budgets:dataset\('Dossier budgets'/);
  assert.match(reporting,/definition\.dataset === 'budgets'/);
  assert.match(reporting,/remainingAmount/);
});
