import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationUrl = new URL('../migrations/025_calendar.sql', import.meta.url);
const serverUrl = new URL('../src/app.js', import.meta.url);
const publicScriptUrl = new URL('../public/app.js', import.meta.url);
const publicHtmlUrl = new URL('../public/index.html', import.meta.url);

test('calendar migration stores dossier entries and per-instance sharing permissions', async () => {
  const migration = await readFile(migrationUrl, 'utf8');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS calendar_entries/);
  assert.match(migration, /entry_type ENUM\('appointment','reminder'\)/);
  assert.match(migration, /REFERENCES dossiers\(id\) ON DELETE CASCADE/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS calendar_shares/);
  assert.match(migration, /permission ENUM\('view','edit'\)/);
  assert.match(migration, /PRIMARY KEY \(instance_id, owner_user_id, shared_with_user_id\)/);
});

test('calendar APIs enforce instance, sharing and dossier access boundaries', async () => {
  const server = await readFile(serverUrl, 'utf8');
  for (const route of [
    "app.get('/api/calendar'", "app.get('/api/calendar/shares'", "app.put('/api/calendar/shares'",
    "app.post('/api/calendar'", "app.patch('/api/calendar/:id'", "app.delete('/api/calendar/:id'",
    "app.get('/api/dossiers/:id/calendar'"
  ]) assert.ok(server.includes(route), `missing route: ${route}`);
  assert.match(server, /calendarEntryAccess/);
  assert.match(server, /requireDossierAccess\(dossierId, requestUser\)/);
  assert.match(server, /ce\.instance_id=\?/);
  assert.match(server, /d\.is_private=FALSE OR d\.primary_worker_id=\? OR d\.secondary_worker_id=\?/);
  assert.match(server, /Calendar sharing is limited to users in this instance/);
});

test('calendar appears in the main navigation and dossier schedule workspace', async () => {
  const [script, html] = await Promise.all([readFile(publicScriptUrl, 'utf8'),readFile(publicHtmlUrl, 'utf8')]);
  assert.match(html, /data-view="calendar"/);
  assert.match(script, /async function renderCalendar/);
  assert.match(script, /label:'Schedule'/);
  assert.match(script, /data-action="new-calendar-entry"/);
  assert.match(script, /data-action="share-calendar"/);
  assert.match(script, /data-action="complete-calendar-entry"/);
  assert.match(script, /function checkCalendarAlerts/);
  assert.match(script, /Notification\.requestPermission/);
});
