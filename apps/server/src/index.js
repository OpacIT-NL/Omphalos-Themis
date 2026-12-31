import { loadConfig } from './config.js';
import { createDatabase, verifyDatabaseConnection } from './db.js';
import { buildApp } from './app.js';
import { startMailWorker } from './mail.js';

const config = loadConfig();
const db = createDatabase(config);
let databaseCipher;
try { databaseCipher = await verifyDatabaseConnection(db, config); }
catch (error) { await db.end(); throw error; }
const { app, mail } = await buildApp({ db, config });
app.log.info({ encrypted: Boolean(databaseCipher), cipher: databaseCipher || undefined }, 'Database connection established');
const stopMail = startMailWorker(mail, config, app.log);

const shutdown = async signal => {
  app.log.info({ signal }, 'Stopping Themis');
  stopMail();
  await app.close();
  await db.end();
  process.exit(0);
};
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });

