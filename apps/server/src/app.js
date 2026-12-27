import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import formbody from '@fastify/formbody';
import fastifyStatic from '@fastify/static';
import { authService } from './auth.js';
import { audit } from './db.js';
import { encryptSecret, hashPassword, normalizeUsername, validatePassword } from './security.js';
import { mailService } from './mail.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const required = (value, label, max = 255) => {
  const clean = String(value || '').trim();
  if (!clean || clean.length > max) throw Object.assign(new Error(`${label} is required and must be at most ${max} characters.`), { statusCode: 400 });
  return clean;
};
const port = value => {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 65535) throw Object.assign(new Error('Port must be between 1 and 65535.'), { statusCode: 400 });
  return number;
};
const email = value => {
  const clean = required(value, 'E-mail address', 320);
  if (!/^[^\s@]+@[^\s@]+$/.test(clean)) throw Object.assign(new Error('Use a valid e-mail address.'), { statusCode: 400 });
  return clean;
};

export async function buildApp({ db, config }) {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'info', redact: ['req.headers.cookie', 'req.headers.authorization', 'body.password'] }, bodyLimit: 2 * 1024 * 1024 });
  await app.register(cookie);
  await app.register(formbody);
  await app.register(fastifyStatic, { root, prefix: '/', wildcard: false });
  const auth = authService(db, config);
  const mail = mailService(db, config, app.log);
  const user = { preHandler: auth.requireUser };
  const admin = { preHandler: auth.requireAdmin };

  app.setErrorHandler((error, request, reply) => {
    request.log[error.statusCode && error.statusCode < 500 ? 'info' : 'error']({ err: error }, 'Request failed');
    reply.code(error.statusCode || 500).send({ error: error.statusCode && error.statusCode < 500 ? error.message : 'Internal server error.' });
  });

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('content-security-policy', "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    return payload;
  });

  app.get('/api/health', async () => ({ status: 'ok' }));
  app.post('/api/auth/login', async (request, reply) => ({ user: await auth.login(normalizeUsername(request.body?.username), String(request.body?.password || ''), reply, `${request.ip}:${String(request.body?.username || '').toLowerCase()}`) }));
  app.post('/api/auth/logout', user, async (request, reply) => { await auth.logout(request, reply); return { ok: true }; });
  app.get('/api/me', user, async request => ({ user: request.user }));

  app.get('/api/users', admin, async () => {
    const [rows] = await db.query('SELECT id,username,display_name AS displayName,role,active,created_at AS createdAt FROM users ORDER BY display_name');
    return { users: rows };
  });
  app.post('/api/users', admin, async request => {
    const id = randomUUID(), username = normalizeUsername(request.body?.username), displayName = required(request.body?.displayName, 'Display name', 120);
    validatePassword(request.body?.password);
    const role = request.body?.role === 'admin' ? 'admin' : 'user';
    try { await db.execute('INSERT INTO users (id,username,display_name,password_hash,role) VALUES (?,?,?,?,?)', [id, username, displayName, await hashPassword(request.body.password), role]); }
    catch (error) { if (error.code === 'ER_DUP_ENTRY') throw Object.assign(new Error('That username already exists.'), { statusCode: 409 }); throw error; }
    await audit(db, request.user.id, 'user.created', 'user', id, { username, role });
    return { id, username, displayName, role };
  });

  app.get('/api/clients', user, async () => {
    const [rows] = await db.query('SELECT id,code,name,email,phone,address_text AS address,notes,created_at AS createdAt FROM clients ORDER BY name');
    return { clients: rows };
  });
  app.post('/api/clients', user, async request => {
    const body = request.body || {}, id = randomUUID(), name = required(body.name, 'Client name', 200);
    await db.execute('INSERT INTO clients (id,code,name,email,phone,address_text,notes,created_by) VALUES (?,?,?,?,?,?,?,?)', [id, body.code?.trim() || null, name, body.email?.trim() || null, body.phone?.trim() || null, body.address?.trim() || null, body.notes?.trim() || null, request.user.id]);
    await audit(db, request.user.id, 'client.created', 'client', id, { name });
    return { id };
  });

  app.get('/api/dossiers', user, async () => {
    const [rows] = await db.query(`SELECT d.id,d.reference,d.title,d.status,d.description,d.opened_at AS openedAt,d.closed_at AS closedAt,d.client_id AS clientId,c.name AS clientName,COUNT(dm.message_id) AS messageCount FROM dossiers d LEFT JOIN clients c ON c.id=d.client_id LEFT JOIN dossier_messages dm ON dm.dossier_id=d.id GROUP BY d.id,c.name ORDER BY d.updated_at DESC`);
    return { dossiers: rows };
  });
  app.post('/api/dossiers', user, async request => {
    const body = request.body || {}, id = randomUUID(), reference = required(body.reference, 'Reference', 80), title = required(body.title, 'Title', 240);
    await db.execute('INSERT INTO dossiers (id,reference,title,client_id,status,description,opened_at,created_by) VALUES (?,?,?,?,?,?,?,?)', [id, reference, title, body.clientId || null, 'open', body.description?.trim() || null, body.openedAt || new Date().toISOString().slice(0, 10), request.user.id]);
    await audit(db, request.user.id, 'dossier.created', 'dossier', id, { reference });
    return { id };
  });
  app.get('/api/dossiers/:id/messages', user, async request => {
    const [rows] = await db.execute(`SELECT m.id,m.subject,m.from_json AS sender,m.sent_at AS sentAt,m.received_at AS receivedAt,m.text_body AS textBody FROM dossier_messages dm JOIN email_messages m ON m.id=dm.message_id WHERE dm.dossier_id=? ORDER BY COALESCE(m.received_at,m.sent_at) DESC`, [request.params.id]);
    return { messages: rows.map(row => ({ ...row, sender: JSON.parse(row.sender) })) };
  });
  app.post('/api/dossiers/:id/messages/:messageId', user, async request => {
    await db.execute('INSERT IGNORE INTO dossier_messages (dossier_id,message_id,linked_by) VALUES (?,?,?)', [request.params.id, request.params.messageId, request.user.id]);
    await audit(db, request.user.id, 'message.linked', 'dossier', request.params.id, { messageId: request.params.messageId });
    return { ok: true };
  });

  app.get('/api/messages', user, async request => {
    const limit = Math.min(Math.max(Number(request.query?.limit) || 100, 1), 250);
    const [rows] = await db.query(`SELECT m.id,m.subject,m.from_json AS sender,m.to_json AS recipients,m.sent_at AS sentAt,m.received_at AS receivedAt,m.text_body AS textBody,a.label AS accountLabel FROM email_messages m JOIN mail_accounts a ON a.id=m.account_id WHERE a.user_id=? OR ?='admin' ORDER BY COALESCE(m.received_at,m.sent_at,m.archived_at) DESC LIMIT ?`, [request.user.id, request.user.role, limit]);
    return { messages: rows.map(row => ({ ...row, sender: JSON.parse(row.sender), recipients: JSON.parse(row.recipients) })) };
  });

  app.get('/api/mail-accounts', admin, async () => {
    const [rows] = await db.query(`SELECT a.id,a.user_id AS userId,u.display_name AS userName,a.label,a.email_address AS emailAddress,a.username,a.imap_host AS imapHost,a.imap_port AS imapPort,a.imap_secure AS imapSecure,a.smtp_host AS smtpHost,a.smtp_port AS smtpPort,a.smtp_secure AS smtpSecure,a.enabled,a.last_sync_at AS lastSyncAt,a.last_error AS lastError FROM mail_accounts a JOIN users u ON u.id=a.user_id ORDER BY u.display_name,a.label`);
    return { accounts: rows };
  });
  app.post('/api/mail-accounts', admin, async request => {
    const body = request.body || {}, id = randomUUID(), password = required(body.password, 'Password', 4096);
    const account = {
      id, userId: required(body.userId, 'User', 36), label: required(body.label, 'Label', 120), emailAddress: email(body.emailAddress), username: required(body.username, 'Mail username', 320),
      imapHost: required(body.imapHost, 'IMAP host'), imapPort: port(body.imapPort || 993), imapSecure: body.imapSecure !== false,
      smtpHost: required(body.smtpHost, 'SMTP host'), smtpPort: port(body.smtpPort || 465), smtpSecure: body.smtpSecure !== false
    };
    await db.execute(`INSERT INTO mail_accounts (id,user_id,label,email_address,username,secret_encrypted,imap_host,imap_port,imap_secure,smtp_host,smtp_port,smtp_secure) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [id, account.userId, account.label, account.emailAddress, account.username, encryptSecret(config.masterKey, id, 'password', password), account.imapHost, account.imapPort, account.imapSecure, account.smtpHost, account.smtpPort, account.smtpSecure]);
    await audit(db, request.user.id, 'mail_account.created', 'mail_account', id, { label: account.label, userId: account.userId });
    return { id };
  });
  app.post('/api/mail-accounts/:id/test', admin, async request => {
    const [rows] = await db.execute('SELECT * FROM mail_accounts WHERE id=?', [request.params.id]);
    if (!rows[0]) throw Object.assign(new Error('Mail account not found.'), { statusCode: 404 });
    await mail.testAccount(rows[0]);
    return { ok: true };
  });
  app.post('/api/mail-accounts/:id/sync', admin, async request => {
    const [rows] = await db.execute('SELECT * FROM mail_accounts WHERE id=?', [request.params.id]);
    if (!rows[0]) throw Object.assign(new Error('Mail account not found.'), { statusCode: 404 });
    await mail.syncAccount(rows[0]);
    return { ok: true };
  });

  app.get('/*', async (request, reply) => reply.sendFile('index.html'));
  return { app, mail };
}

