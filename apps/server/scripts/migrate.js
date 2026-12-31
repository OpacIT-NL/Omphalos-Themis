import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';
import { createDatabase, verifyDatabaseConnection } from '../src/db.js';

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');
const config = loadConfig({ requireKey: false });
const db = createDatabase(config);

try {
  await verifyDatabaseConnection(db, config);
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(100) PRIMARY KEY, applied_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)) ENGINE=InnoDB');
  const [rows] = await db.query('SELECT version FROM schema_migrations');
  const applied = new Set(rows.map(row => row.version));
  for (const filename of (await fs.readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
    if (applied.has(filename)) continue;
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      for (const statement of (await fs.readFile(path.join(directory, filename), 'utf8')).split(/;\s*(?:\r?\n|$)/).map(value => value.trim()).filter(Boolean)) await connection.query(statement);
      await connection.execute('INSERT INTO schema_migrations (version) VALUES (?)', [filename]);
      await connection.commit();
      console.log(`Applied ${filename}`);
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally { connection.release(); }
  }
} finally { await db.end(); }

