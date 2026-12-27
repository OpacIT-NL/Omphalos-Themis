import mysql from 'mysql2/promise';

export function createDatabase(databaseUrl) {
  const url = new URL(databaseUrl.replace(/^mariadb:/, 'mysql:'));
  return mysql.createPool({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    connectionLimit: 10,
    enableKeepAlive: true,
    timezone: 'Z',
    dateStrings: true,
    decimalNumbers: true
  });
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

export async function audit(db, actorId, action, entityType, entityId, details = {}) {
  await db.execute(
    'INSERT INTO audit_events (actor_user_id, action, entity_type, entity_id, details_json) VALUES (?, ?, ?, ?, ?)',
    [actorId || null, action, entityType, entityId || null, JSON.stringify(details)]
  );
}

