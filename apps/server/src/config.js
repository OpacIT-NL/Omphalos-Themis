import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// npm workspace scripts run with apps/server as their working directory.
// Resolve the suite-level .env relative to this module so startup, migrations
// and operator scripts all load the same configuration from any directory.
const rootEnvironment = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.env');
dotenv.config({ path: rootEnvironment, quiet: true });

function integer(name, fallback, { min = 1, max = 65535 } = {}) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be an integer between ${min} and ${max}`);
  return value;
}

function boolean(name, fallback) {
  const value = process.env[name];
  if (value == null) return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${name} must be true or false`);
}

function masterKey(required = true) {
  const encoded = process.env.DOMINO_MASTER_KEY || '';
  const value = Buffer.from(encoded, 'base64');
  if (required && value.length !== 32) throw new Error('DOMINO_MASTER_KEY must be a base64-encoded 32-byte key (run npm run key:generate)');
  return value;
}

function optionalFile(name) {
  const filename = process.env[name]?.trim();
  if (!filename) return null;
  try { return fs.readFileSync(path.resolve(filename)); }
  catch (error) { throw new Error(`${name} could not be read: ${error.message}`); }
}

function isLoopback(hostname) {
  return ['localhost', '127.0.0.1', '::1'].includes(hostname.toLowerCase());
}

export function loadConfig({ requireKey = true } = {}) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required');
  const url = new URL(databaseUrl);
  if (!['mysql:', 'mariadb:'].includes(url.protocol)) throw new Error('DATABASE_URL must use mysql:// or mariadb://');
  const production = process.env.NODE_ENV === 'production';
  const databaseTls = boolean('DATABASE_TLS', !isLoopback(url.hostname));
  if (!databaseTls && !isLoopback(url.hostname)) throw new Error('DATABASE_TLS cannot be false for a non-loopback database host');
  const host = process.env.HOST || '127.0.0.1';
  const tlsKey = optionalFile('TLS_KEY_FILE');
  const tlsCert = optionalFile('TLS_CERT_FILE');
  const tlsCa = optionalFile('TLS_CA_FILE');
  if (Boolean(tlsKey) !== Boolean(tlsCert)) throw new Error('TLS_KEY_FILE and TLS_CERT_FILE must be configured together');
  const trustProxy = boolean('TRUST_PROXY', false);
  const publicUrl = process.env.DOMINO_PUBLIC_URL ? new URL(process.env.DOMINO_PUBLIC_URL) : null;
  const cookieSecure = boolean('COOKIE_SECURE', production || Boolean(tlsCert) || publicUrl?.protocol === 'https:');
  if (production && !cookieSecure) throw new Error('COOKIE_SECURE cannot be false in production');
  if (production && !tlsCert && !(trustProxy && publicUrl?.protocol === 'https:')) {
    throw new Error('Production requires native TLS or TRUST_PROXY=true with an https:// DOMINO_PUBLIC_URL');
  }
  if (publicUrl && production && publicUrl.protocol !== 'https:') throw new Error('DOMINO_PUBLIC_URL must use https:// in production');
  if (!tlsCert && !isLoopback(host) && !(trustProxy && publicUrl?.protocol === 'https:')) {
    throw new Error('Plain HTTP may only bind to a loopback host; configure TLS or a trusted HTTPS proxy');
  }
  const kvkApiEnvironment=process.env.KVK_API_ENVIRONMENT?.trim()||'production';
  if(!['production','test'].includes(kvkApiEnvironment))throw new Error('KVK_API_ENVIRONMENT must be production or test');
  return {
    production,
    host,
    port: integer('PORT', 3100),
    databaseUrl,
    databaseTls: databaseTls ? {
      ca: optionalFile('DATABASE_TLS_CA_FILE'),
      rejectUnauthorized: !boolean('DATABASE_TLS_ALLOW_UNTRUSTED', false)
    } : null,
    https: tlsCert ? { key: tlsKey, cert: tlsCert, ca: tlsCa || undefined, minVersion: 'TLSv1.2' } : null,
    trustProxy,
    publicUrl,
    mailTlsCa: optionalFile('MAIL_TLS_CA_FILE'),
    imapTlsRejectUnauthorized: !boolean('IMAP_TLS_ALLOW_UNTRUSTED', false),
    smtpTlsRejectUnauthorized: !boolean('SMTP_TLS_ALLOW_UNTRUSTED', false),
    masterKey: masterKey(requireKey),
    sessionHours: integer('SESSION_HOURS', 8, { min: 1, max: 720 }),
    cookieSecure,
    mailSyncEnabled: boolean('MAIL_SYNC_ENABLED', false),
    mailSyncIntervalSeconds: integer('MAIL_SYNC_INTERVAL_SECONDS', 300, { min: 30, max: 86400 }),
    documentPdfConverterPath: process.env.DOCUMENT_PDF_CONVERTER_PATH?.trim() || 'libreoffice',
    documentPdfConversionTimeoutMs: integer('DOCUMENT_PDF_CONVERSION_TIMEOUT_SECONDS',120,{min:10,max:600})*1000,
    kvkApiKey:process.env.KVK_API_KEY?.trim()||null,
    kvkApiEnvironment,
    kvkApiTimeoutMs:integer('KVK_API_TIMEOUT_SECONDS',10,{min:2,max:60})*1000
  };
}

