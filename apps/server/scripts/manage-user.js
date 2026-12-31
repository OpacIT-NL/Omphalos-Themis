import readline from 'node:readline/promises';
import { Writable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { createDatabase, verifyDatabaseConnection } from '../src/db.js';
import { hashPassword, normalizeUsername, validatePassword } from '../src/security.js';

async function main() {
  process.stdout.write('\nThemis account setup\n--------------------\n');
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('No interactive terminal was detected. Open a normal terminal in the repository directory and run: npm run admin:create');
  let muted = false;
  const output = new Writable({ write(chunk, encoding, callback) { if (!muted) process.stdout.write(chunk, encoding); callback(); } });
  const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
  const controller = new AbortController();
  rl.on('SIGINT', () => controller.abort());
  rl.on('close', () => controller.abort());
  async function ask(prompt, secret = false) {
    if (!secret) return rl.question(prompt, { signal: controller.signal });
    process.stdout.write(prompt);
    muted = true;
    try { return await rl.question('', { signal: controller.signal }); }
    finally { muted = false; process.stdout.write('\n'); }
  }
  let db;
  try {
    process.stdout.write('Create the first administrator account. Press Ctrl+C to cancel.\n\n');
    const username = normalizeUsername(await ask('Username (used to sign in): '));
    const displayName = (await ask('Display name: ')).trim();
    if (!displayName || displayName.length > 120) throw new Error('Display name must be 1–120 characters.');
    const roleInput = (await ask('Role [admin/user] (admin): ')).trim().toLowerCase();
    const role = roleInput || 'admin';
    if (!['admin', 'user'].includes(role)) throw new Error('Role must be admin or user.');
    const password = await ask('Password (at least 12 characters; hidden): ', true);
    validatePassword(password);
    if (password !== await ask('Confirm password: ', true)) throw new Error('Passwords do not match.');
    const config = loadConfig({ requireKey: false });
    db = createDatabase(config);
    await verifyDatabaseConnection(db, config);
    const id = randomUUID();
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute('INSERT INTO users (id,username,display_name,password_hash,role) VALUES (?,?,?,?,?)', [id,username,displayName,await hashPassword(password),role]);
      await connection.execute("INSERT INTO instance_members (instance_id,user_id,role) VALUES ('00000000-0000-4000-8000-000000000001',?,?)", [id,role]);
      await connection.commit();
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
    console.log(`Created ${role} account ${username}. You can now sign in.`);
  } finally { rl.close(); await db?.end(); }
}

main().catch(error => { console.error(error.name === 'AbortError' ? 'Cancelled.' : error.code === 'ER_DUP_ENTRY' ? 'That username already exists.' : error.message); process.exitCode = 1; });

