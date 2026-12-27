import { loadConfig } from './config.js';
import { createDatabase } from './db.js';
import { buildApp } from './app.js';
import { startMailWorker } from './mail.js';

const config = loadConfig();
const db = createDatabase(config.databaseUrl);
const { app, mail } = await buildApp({ db, config });
const stopMail = startMailWorker(mail, config, app.log);

const shutdown = async signal => {
  app.log.info({ signal }, 'Stopping Domino');
  stopMail();
  await app.close();
  await db.end();
  process.exit(0);
};
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });

