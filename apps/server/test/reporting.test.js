import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { executeReport, normalizeReportDefinition, publicReportCatalog, shapeReportRows } from '../src/reporting.js';

test('report catalog covers Themis and all operational ITSM datasets', () => {
  const ids=new Set(publicReportCatalog().map(item=>item.id));
  for(const id of ['time','dossiers','budgets','quotes','invoices','transactions','agreed_rates','clients','documents','mail','calendar','incidents','changes','change_activities','problems','events','operations','ubm','knowledge','assets'])assert.ok(ids.has(id),`missing dataset ${id}`);
});

test('report definitions validate every dynamic column and row limit', () => {
  const definition=normalizeReportDefinition({dataset:'time',columns:['startedAt','durationSeconds'],groupBy:'userName',sortBy:'durationSeconds',sortDirection:'asc',limit:250,filters:{billable:'true'}});
  assert.deepEqual(definition.columns,['startedAt','durationSeconds']);
  assert.equal(definition.groupBy,'userName');
  assert.equal(definition.filters.billable,'true');
  assert.throws(()=>normalizeReportDefinition({dataset:'time',columns:['not_sql']}),/valid report columns/);
  assert.throws(()=>normalizeReportDefinition({dataset:'unknown'}),/valid report dataset/);
  assert.throws(()=>normalizeReportDefinition({dataset:'time',limit:5001}),/between 1 and 5,000/);
});

test('report results support filtering, sorting, grouping and dataset summaries', () => {
  const definition=normalizeReportDefinition({dataset:'time',columns:['userName','durationSeconds'],groupBy:'userName',sortBy:'durationSeconds',sortDirection:'desc',filters:{billable:'true'},limit:100});
  const result=shapeReportRows([
    {userName:'Alex',durationSeconds:600,billable:true},{userName:'Sam',durationSeconds:1200,billable:false},{userName:'Alex',durationSeconds:300,billable:true}
  ],definition);
  assert.equal(result.totalRows,2);
  assert.deepEqual(result.rows.map(row=>row.durationSeconds),[600,300]);
  assert.deepEqual(result.groups,[{label:'Alex',count:2,value:900}]);
  assert.equal(result.summary.find(item=>item.label==='Billable time').value,900);
});

test('every report query binds exactly the parameters it declares', async () => {
  const db={execute:async(sql,values)=>{assert.equal((sql.match(/\?/g)||[]).length,values.length,sql);return [[]];}};
  for(const item of publicReportCatalog())await executeReport(db,{id:'user-1',instanceId:'instance-1',role:'user'},{dataset:item.id,from:'',to:''});
});

test('saved reports are personal and reporting sources retain instance and private dossier boundaries', async () => {
  const [migration,server,engine]=await Promise.all([
    readFile(new URL('../migrations/027_saved_reports.sql',import.meta.url),'utf8'),
    readFile(new URL('../src/app.js',import.meta.url),'utf8'),
    readFile(new URL('../src/reporting.js',import.meta.url),'utf8')
  ]);
  assert.match(migration,/UNIQUE saved_reports_owner_name_uq \(instance_id,owner_user_id,name\)/);
  assert.match(server,/app\.post\('\/api\/reporting\/run'/);
  assert.match(server,/owner_user_id=\?/);
  assert.match(engine,/d\.is_private=FALSE OR d\.primary_worker_id=\? OR d\.secondary_worker_id=\?/);
  assert.match(engine,/mail_account_users/);
  assert.match(engine,/calendar_shares/);
});

test('main workspace exposes saved reports, grouped bars and safe CSV export', async () => {
  const [html,script]=await Promise.all([readFile(new URL('../public/index.html',import.meta.url),'utf8'),readFile(new URL('../public/app.js',import.meta.url),'utf8')]);
  assert.match(html,/data-view="reports"/);
  assert.match(script,/async function renderReports/);
  assert.match(script,/id="saved-report-select"/);
  assert.match(script,/class="report-bar"/);
  assert.match(script,/Export CSV/);
  assert.ok(script.includes("if(/^[=+\\-@]/.test"));
});
