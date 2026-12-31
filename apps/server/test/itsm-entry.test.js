import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../src/app.js';

const config = {
  production: false,
  https: null,
  trustProxy: false,
  cookieSecure: false,
  sessionHours: 8,
  masterKey: Buffer.alloc(32),
  mailTlsCa: null,
  imapTlsRejectUnauthorized: true,
  smtpTlsRejectUnauthorized: true
};
const db = {
  execute: async () => [[]],
  query: async () => [[]],
  getConnection: async () => { throw new Error('A database connection was not expected in this test.'); }
};

test('ITSM has a standalone entry point instead of falling through to Themis', async t => {
  const { app } = await buildApp({ db, config });
  t.after(() => app.close());

  const response = await app.inject({ method:'GET', url:'/itsm.html' });
  assert.equal(response.statusCode, 200);
  assert.match(response.headers['content-type'], /^text\/html/);
  assert.match(response.body, /<title>Themis ITSM<\/title>/);
  assert.match(response.body, /src="\/itsm-full\.js\?v=[^"]+"/);
  assert.match(response.body, /href="\/itsm-full\.css\?v=[^"]+"/);
  assert.match(response.body, /href="\/itsm-tables\.css\?v=[^"]+"/);
  assert.match(response.body, /href="\/itsm-editors\.css\?v=[^"]+"/);
  assert.match(response.body, /id="login-return-domino"/);
  assert.doesNotMatch(response.body, /<dialog/);
  assert.doesNotMatch(response.body, /src="\/app\.js"/);

  const script = await app.inject({ method:'GET', url:'/itsm-full.js' });
  assert.equal(script.statusCode, 200);
  assert.match(script.body, /id="return-domino"/);
  assert.match(script.body, /location\.assign\('\/'\)/);
  assert.match(script.body, /configSections=/);
  assert.match(script.body, /priority_matrix/);
  assert.match(script.body, /wireRecordConfiguration/);
  assert.match(script.body, /updateDossierOptions/);
  assert.match(script.body, /state\.dossiers\.filter\(x=>x\.clientId===client\)/);
  assert.match(script.body, /state\.emailTemplates\.filter/);
  assert.match(script.body, /assetCustomFields/);
  assert.match(script.body, /activateEditor/);
  assert.match(script.body, /closeEditorTab/);
  assert.match(script.body, /editTemplateActivity/);
  assert.match(script.body, /editAssetConfiguration/);
  assert.match(script.body, /editAssetConnection/);
  assert.match(script.body, /startPresence/);
  assert.match(script.body, /data-add-link/);
  assert.match(script.body, /editApiToken/);
  assert.match(script.body, /const iconShapes=/);
  assert.match(script.body, /function uiIcon/);
  assert.match(script.body, /width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"/);
  assert.match(script.body, /incident:\['Incident Management','phone'\]/);
  assert.match(script.body, /new-problem[^`]+uiIcon\('alert'\)/);
  assert.doesNotMatch(script.body, /showModal/);
  assert.doesNotMatch(script.body, /Configuratie \(JSON\)/);

  for (const tableContract of [
    "['number','Nummer'],['client','Klant'],['contact','Persoon'],['category','Categorie'],['title','Titel'],['status','Status'],['group','Groep'],['operator','Behandelaar']",
    "['number','Nummer'],['phase','Fase'],['client','Klant'],['contact','Persoon'],['category','Categorie'],['title','Titel'],['status','Status'],['group','Groep'],['operator','Eigenaar']",
    "['number','Nummer'],['parent','Wijziging'],['title','Activiteit'],['status','Status'],['group','Groep'],['operator','Behandelaar']",
    "['number','Nummer'],['category','Categorie'],['subcategory','Subcategorie'],['object','Object'],['description','Omschrijving'],['incident','Incident']",
    "['layer','Laag'],['number','Nummer'],['title','Titel'],['parentTitle','Bovenliggend'],['category','Categorie'],['subcategory','Subcategorie'],['status','Status'],['group','Team'],['operator','Behandelaar']",
    "['newsType','Type'],['title','Titel'],['ssp','SelfService'],['operatorHome','Behandelaars Home'],['login','Inlogpagina'],['created','Aangemaakt']"
  ]) assert.ok(script.body.includes(tableContract), `missing table contract: ${tableContract}`);
  assert.match(script.body, /const perPage=100/);
  assert.match(script.body, /function selectRecordRow/);
  assert.match(script.body, /document\.addEventListener\('dblclick'/);
  assert.match(script.body, /data-caller-tab="incidents"/);
  assert.match(script.body, /<th>ID<\/th><th>Type<\/th><th>Object ID<\/th>/);
  for (const restoredControl of [
    'Onderliggende taken',
    'Incident maken van event',
    'Bevestigen en sluiten',
    'data-support-member',
    'Self Service Portal',
    'Commentaar bewerken',
    'data-send-mail-rule',
    'data-assign-me'
  ]) assert.ok(script.body.includes(restoredControl), `missing restored GUI control: ${restoredControl}`);
  for (const settingsControl of [
    'Update ITSM',
    'Asset Connections',
    'Configuration Templates',
    'Categoriebeheer',
    'Filter op soort',
    'Beschikbare variabelen',
    'data-revoke-api-token',
    'asset_configuration_template'
  ]) assert.ok(script.body.includes(settingsControl), `missing settings parity control: ${settingsControl}`);

  const editorStyles = await app.inject({ method:'GET', url:'/itsm-editors.css' });
  assert.equal(editorStyles.statusCode, 200);
  assert.match(editorStyles.body, /\.editor-workspace/);

  const tableStyles = await app.inject({ method:'GET', url:'/itsm-tables.css' });
  assert.equal(tableStyles.statusCode, 200);
  assert.match(tableStyles.body, /\.table-preview-panel/);
  assert.match(tableStyles.body, /\.table-pagination/);
  assert.match(tableStyles.body, /tr\.is-selected/);
  assert.match(tableStyles.body, /\.support-member-list/);
  assert.match(tableStyles.body, /\.itsm-icon/);
  assert.match(tableStyles.body, /\.rail \.itsm-icon/);
});

test('missing ITSM resources do not fall through to the Themis application', async t => {
  const { app } = await buildApp({ db, config });
  t.after(() => app.close());

  const response = await app.inject({ method:'GET', url:'/itsm-missing.js' });
  assert.equal(response.statusCode, 404);
  assert.deepEqual(response.json(), { error:'ITSM resource not found.' });
});
