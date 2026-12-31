import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';

test('configuration accepts a MariaDB URL', () => {
  const before = { ...process.env };
  try {
    process.env.DATABASE_URL = 'mariadb://user:pass@localhost/domino';
    process.env.DOMINO_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
    assert.equal(loadConfig().databaseUrl.startsWith('mariadb:'), true);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
    Object.assign(process.env, before);
  }
});

test('KvK API settings default to secure production and support the official test environment',()=>{
  const before={...process.env};
  try{
    process.env.DATABASE_URL='mysql://user:pass@localhost/domino';process.env.DOMINO_MASTER_KEY=Buffer.alloc(32,7).toString('base64');
    process.env.KVK_API_KEY='server-secret';process.env.KVK_API_ENVIRONMENT='test';process.env.KVK_API_TIMEOUT_SECONDS='12';
    const config=loadConfig();assert.equal(config.kvkApiKey,'server-secret');assert.equal(config.kvkApiEnvironment,'test');assert.equal(config.kvkApiTimeoutMs,12000);
    process.env.KVK_API_ENVIRONMENT='invalid';assert.throws(()=>loadConfig(),/production or test/);
  }finally{for(const key of Object.keys(process.env))if(!(key in before))delete process.env[key];Object.assign(process.env,before);}
});

test('remote database connections enable certificate-verified TLS by default', () => {
  const before = { ...process.env };
  try {
    process.env.NODE_ENV = 'development';
    process.env.DATABASE_URL = 'mysql://user:pass@db.example.test/domino';
    process.env.DOMINO_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
    delete process.env.DATABASE_TLS;
    delete process.env.DATABASE_TLS_ALLOW_UNTRUSTED;
    assert.ok(loadConfig().databaseTls);
    assert.equal(loadConfig().databaseTls.rejectUnauthorized, true);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
    Object.assign(process.env, before);
  }
});

test('database, IMAP and SMTP certificate exceptions are independently configurable', () => {
  const before = { ...process.env };
  try {
    process.env.NODE_ENV = 'development';
    process.env.DATABASE_URL = 'mysql://user:pass@db.example.test/domino';
    process.env.DOMINO_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
    process.env.DATABASE_TLS_ALLOW_UNTRUSTED = 'true';
    process.env.IMAP_TLS_ALLOW_UNTRUSTED = 'true';
    process.env.SMTP_TLS_ALLOW_UNTRUSTED = 'false';
    const config = loadConfig();
    assert.equal(config.databaseTls.rejectUnauthorized, false);
    assert.equal(config.imapTlsRejectUnauthorized, false);
    assert.equal(config.smtpTlsRejectUnauthorized, true);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
    Object.assign(process.env, before);
  }
});

test('production refuses insecure cookies', () => {
  const before = { ...process.env };
  try {
    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = 'mysql://user:pass@localhost/domino';
    process.env.DOMINO_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
    process.env.COOKIE_SECURE = 'false';
    assert.throws(() => loadConfig(), /COOKIE_SECURE cannot be false/);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
    Object.assign(process.env, before);
  }
});

test('production accepts an explicit trusted HTTPS proxy boundary', () => {
  const before = { ...process.env };
  try {
    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = 'mysql://user:pass@localhost/domino';
    process.env.DOMINO_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
    process.env.COOKIE_SECURE = 'true';
    process.env.TRUST_PROXY = 'true';
    process.env.DOMINO_PUBLIC_URL = 'https://domino.example.test';
    delete process.env.TLS_KEY_FILE;
    delete process.env.TLS_CERT_FILE;
    assert.equal(loadConfig().trustProxy, true);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
    Object.assign(process.env, before);
  }
});

