import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('commercial migration stores scoped rates, numbered documents, line snapshots and transactions', async () => {
  const migration=await readFile(new URL('../migrations/035_commercial_documents.sql',import.meta.url),'utf8');
  for(const table of ['commercial_number_sequences','agreed_rates','quotes','quote_lines','invoices','invoice_lines','commercial_transactions'])assert.match(migration,new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`));
  assert.match(migration,/scope_type='client'.*scope_type='dossier'/s);
  assert.match(migration,/UNIQUE quotes_instance_number_uq/);
  assert.match(migration,/UNIQUE invoices_instance_number_uq/);
  assert.match(migration,/transaction_type ENUM\('payment','refund','credit','expense'\)/);
});

test('commercial API enforces private dossier access and supports quote conversion', async () => {
  const source=await readFile(new URL('../src/app.js',import.meta.url),'utf8');
  assert.match(source,/app\.get\('\/api\/dossiers\/:id\/commercial'/);
  assert.match(source,/app\.get\('\/api\/clients\/:id\/commercial'/);
  assert.match(source,/app\.post\('\/api\/agreed-rates'/);
  assert.match(source,/app\.post\('\/api\/quotes\/:id\/convert-to-invoice'/);
  assert.match(source,/app\.post\('\/api\/commercial-transactions'/);
  assert.match(source,/await requireDossierAccess\(dossierId,requestUser,executor\)/);
  assert.match(source,/const scopeSql=dossierId\?'dossier_id':'client_id'/);
  assert.doesNotMatch(source,/scopeSql=dossierId\?'dossier_id=\?':'client_id=\?'/);
  assert.doesNotMatch(source,/\$\{scopeSql\}=\?=\?/);
});

test('client cards and dossier tabs expose complete commercial workflows', async () => {
  const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  assert.match(source,/id:'commercial', label:'Commercial'/);
  assert.match(source,/function commercialWorkspace/);
  for(const action of ['new-agreed-rate','new-quote','convert-quote','new-invoice','new-commercial-transaction'])assert.match(source,new RegExp(`data-action="${action}"`));
  assert.match(source,/api\(`\/api\/clients\/\$\{encodeURIComponent\(id\)\}\/commercial`\)/);
});
