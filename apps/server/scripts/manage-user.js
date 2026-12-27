import readline from 'node:readline/promises';
import { Writable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db.js';
import { hashPassword, normalizeUsername, validatePassword } from '../src/security.js';

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Run this command in an interactive terminal. Passwords are not accepted in command arguments or environment variables.');
  let muted = false;
  const output = new Writable({ write(chunk, encoding, callback) { if (!muted) process.stdout.write(chunk, encoding); callback(); } });
  const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
  const controller = new AbortController();
  rl.on('SIGINT', () => controller.abort());
  rl.on('close', () => controller.abort());
  async function ask(prompt, secret = false) {
    process.stdout.write(prompt); muted = secret;
    try { return await rl.question('', { signal: controller.signal }); }
    finally { muted = false; if (secret) process.stdout.write('\n'); }
  }
  let db;
  try {
    const username = normalizeUsername(await ask('Username: '));
    const displayName = (await ask('Display name: ')).trim();
    if (!displayName || displayName.length > 120) throw new Error('Display name must be 1–120 characters.');
    const roleInput = (await ask('Role [admin/user] (admin): ')).trim().toLowerCase();
    const role = roleInput || 'admin';
    if (!['admin', 'user'].includes(role)) throw new Error('Role must be admin or user.');
    const password = await ask('Password (at least 12 characters; hidden): ', true);
    validatePassword(password);
    if (password !== await ask('Confirm password: ', true)) throw new Error('Passwords do not match.');
    db = createDatabase(loadConfig({ requireKey: false }).databaseUrl);
    await db.execute('INSERT INTO users (id,username,display_name,password_hash,role) VALUES (?,?,?,?,?)', [randomUUID(), username, displayName, await hashPassword(password), role]);
    console.log(`Created ${role} account ${username}. You can now sign in.`);
  } finally { rl.close(); await db?.end(); }
}

main().catch(error => { console.error(error.name === 'AbortError' ? 'Cancelled.' : error.code === 'ER_DUP_ENTRY' ? 'That username already exists.' : error.message); process.exitCode = 1; });

