import mysql from 'mysql2/promise';

export function createDatabase(config) {
  const url = new URL(config.databaseUrl.replace(/^mariadb:/, 'mysql:'));
  return mysql.createPool({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    connectionLimit: 10,
    enableKeepAlive: true,
    ssl: config.databaseTls ? {
      rejectUnauthorized: config.databaseTls.rejectUnauthorized,
      verifyIdentity: config.databaseTls.rejectUnauthorized,
      minVersion: 'TLSv1.2',
      ...(config.databaseTls.ca ? { ca: config.databaseTls.ca } : {})
    } : undefined,
    timezone: 'Z',
    dateStrings: true,
    decimalNumbers: true
  });
}

export async function verifyDatabaseConnection(db, config) {
  const [rows] = await db.query("SHOW SESSION STATUS LIKE 'Ssl_cipher'");
  const cipher = rows[0]?.Value || rows[0]?.VALUE || '';
  if (config.databaseTls && !cipher) throw new Error('Database TLS was required, but the connection did not negotiate a TLS cipher');
  return cipher || null;
}

export async function transaction(db, work) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function audit(db, actorId, action, entityType, entityId, details = {}, instanceId = null) {
  await db.execute(
    'INSERT INTO audit_events (instance_id, actor_user_id, action, entity_type, entity_id, details_json) VALUES (?, ?, ?, ?, ?, ?)',
    [instanceId,actorId || null,action,entityType,entityId || null,JSON.stringify(details)]
  );
}

