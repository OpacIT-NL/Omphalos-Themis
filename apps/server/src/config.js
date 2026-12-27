import 'dotenv/config';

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

export function loadConfig({ requireKey = true } = {}) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required');
  const url = new URL(databaseUrl);
  if (!['mysql:', 'mariadb:'].includes(url.protocol)) throw new Error('DATABASE_URL must use mysql:// or mariadb://');
  return {
    host: process.env.HOST || '127.0.0.1',
    port: integer('PORT', 3100),
    databaseUrl,
    masterKey: masterKey(requireKey),
    sessionHours: integer('SESSION_HOURS', 8, { min: 1, max: 720 }),
    cookieSecure: boolean('COOKIE_SECURE', process.env.NODE_ENV === 'production'),
    mailSyncEnabled: boolean('MAIL_SYNC_ENABLED', false),
    mailSyncIntervalSeconds: integer('MAIL_SYNC_INTERVAL_SECONDS', 300, { min: 30, max: 86400 })
  };
}

