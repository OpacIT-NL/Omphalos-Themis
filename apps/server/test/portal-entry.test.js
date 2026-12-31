import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import { buildApp } from '../src/app.js';

const config = {
  production:false,
  https:null,
  trustProxy:false,
  cookieSecure:false,
  sessionHours:8,
  masterKey:Buffer.alloc(32),
  mailTlsCa:null,
  imapTlsRejectUnauthorized:true,
  smtpTlsRejectUnauthorized:true
};
const db = {
  execute:async()=>[[]],
  query:async()=>[[]],
  getConnection:async()=>{ throw new Error('A database connection was not expected in this test.'); }
};

test('self-service portal has an isolated browser entry point', async t => {
  const { app }=await buildApp({db,config});
  t.after(()=>app.close());

  const response=await app.inject({method:'GET',url:'/portal'});
  assert.equal(response.statusCode,200);
  assert.match(response.headers['content-type'],/^text\/html/);
  assert.match(response.headers['cache-control'],/no-store/);
  assert.match(response.body,/Themis Selfservice/);
  assert.match(response.body,/id="portal-login-form"/);
  assert.match(response.body,/id="portal-reset-form"/);
  assert.match(response.body,/src="\/portal\.js"/);

  const script=await app.inject({method:'GET',url:'/portal.js'});
  assert.equal(script.statusCode,200);
  assert.match(script.body,/\/api\/portal\/bootstrap/);
  assert.match(script.body,/dossierDetail/);
  assert.match(script.body,/recordDetail/);
  assert.match(script.body,/forgot-password/);
});

test('missing portal resources never fall through to Themis', async t => {
  const { app }=await buildApp({db,config});
  t.after(()=>app.close());
  const response=await app.inject({method:'GET',url:'/portal-missing.js'});
  assert.equal(response.statusCode,404);
  assert.deepEqual(response.json(),{error:'Portal resource not found.'});
});

test('portal migrations create isolated sessions, dossier sharing and safe attachment visibility', async () => {
  const schema=await fs.readFile(new URL('../migrations/022_self_service_portal.sql',import.meta.url),'utf8');
  const visibility=await fs.readFile(new URL('../migrations/023_portal_attachment_visibility.sql',import.meta.url),'utf8');
  for(const name of ['itsm_portal_sessions','itsm_portal_password_resets','dossier_portal_comments'])assert.match(schema,new RegExp(`CREATE TABLE IF NOT EXISTS ${name}`));
  assert.match(schema,/portal_access/);
  assert.match(schema,/itsm_portal_manager/);
  assert.match(visibility,/internal_only BOOLEAN NOT NULL DEFAULT TRUE/);
});
