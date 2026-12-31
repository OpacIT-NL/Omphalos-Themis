import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const publicScriptUrl = new URL('../public/app.js', import.meta.url);
const stylesUrl = new URL('../public/styles.css', import.meta.url);
const serverUrl = new URL('../src/app.js', import.meta.url);
const notesMigrationUrl = new URL('../migrations/024_dossier_notes.sql', import.meta.url);

test('dossiers use tabbed overview, notes, time, files and archived-mail workspaces', async () => {
  const script = await readFile(publicScriptUrl, 'utf8');
  for (const label of ['Overview', 'Notes', 'Time registration', 'Files', 'Archived mail']) {
    assert.ok(script.includes(`label:'${label}'`), `missing dossier tab: ${label}`);
  }
  assert.match(script, /function renderDossierTabbed/);
  assert.match(script, /data-action="dossier-tab"/);
  assert.match(script, /class="dossier-browser dossier-mail-browser"/);
  assert.match(script, /data-action="preview-dossier-message"/);
  assert.match(script, /data-action="select-dossier-document"/);
  assert.match(script, /Open this file in ONLYOFFICE Desktop Editors/);
});

test('dossier notes support internal CRUD behind dossier access checks', async () => {
  const [script, server, migration] = await Promise.all([
    readFile(publicScriptUrl, 'utf8'), readFile(serverUrl, 'utf8'), readFile(notesMigrationUrl, 'utf8')
  ]);
  assert.match(script, /data-action="new-dossier-note"/);
  assert.match(script, /data-action="edit-dossier-note"/);
  assert.match(script, /data-action="delete-dossier-note"/);
  assert.match(server, /app\.get\('\/api\/dossiers\/:id\/notes'/);
  assert.match(server, /app\.post\('\/api\/dossiers\/:id\/notes'/);
  assert.match(server, /app\.patch\('\/api\/dossiers\/:id\/notes\/:noteId'/);
  assert.match(server, /app\.delete\('\/api\/dossiers\/:id\/notes\/:noteId'/);
  assert.ok((server.match(/requireDossierAccess\(request\.params\.id, request\.user\)/g) || []).length >= 4);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS dossier_notes/);
  assert.match(migration, /REFERENCES dossiers\(id\) ON DELETE CASCADE/);
});

test('dossier browsers have three-pane styling with responsive fallback', async () => {
  const styles = await readFile(stylesUrl, 'utf8');
  assert.match(styles, /\.dossier-browser \{[^}]*grid-template-columns:/s);
  assert.match(styles, /\.dossier-browser-tree/);
  assert.match(styles, /\.dossier-browser-list/);
  assert.match(styles, /\.dossier-browser-reading/);
  assert.match(styles, /\.document-inline-frame/);
});

test('dossier previews remain scoped and only safe file types render inline', async () => {
  const server = await readFile(serverUrl, 'utf8');
  assert.match(server, /app\.get\('\/api\/dossiers\/:id\/messages\/:messageId'/);
  assert.match(server, /sanitizeMailHtml\(row\.htmlBody\)/);
  assert.match(server, /safeInlineType/);
  assert.match(server, /image\\\/\(\?:avif\|gif\|jpeg\|png\|webp\)/);
  assert.match(server, /x-content-type-options', 'nosniff'/);
});
