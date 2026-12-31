import { digest, token, verifyPassword } from './security.js';

const COOKIE = 'domino_session';

export function authService(db, config) {
  async function instanceList(userId) {
    const [rows] = await db.execute(`SELECT i.id,i.instance_key AS instanceKey,i.name,im.role
      FROM instance_members im JOIN instances i ON i.id=im.instance_id
      WHERE im.user_id=? AND i.active=TRUE ORDER BY (i.instance_key='DEFAULT') DESC,i.name`, [userId]);
    return rows;
  }

  async function session(request) {
    const raw = request.cookies[COOKIE];
    if (!raw) return null;
    const [rows] = await db.execute(
      `SELECT u.id,u.username,u.display_name AS displayName,im.role,s.csrf_token AS csrfToken,
        i.id AS instanceId,i.instance_key AS instanceKey,i.name AS instanceName
       FROM sessions s JOIN users u ON u.id=s.user_id
       JOIN instances i ON i.id=s.active_instance_id AND i.active=TRUE
       JOIN instance_members im ON im.instance_id=i.id AND im.user_id=u.id
       WHERE s.token_hash=? AND s.expires_at > UTC_TIMESTAMP(6) AND u.active=TRUE`,
      [digest(raw)]
    );
    if (!rows[0]) return null;
    return { ...rows[0], instances:await instanceList(rows[0].id) };
  }

  const failures = new Map();
  async function login(username, password, reply, rateKey = username) {
    const now = Date.now(), limit = failures.get(rateKey);
    if (limit?.until > now && limit.count >= 8) throw Object.assign(new Error('Too many sign-in attempts. Try again later.'), { statusCode: 429 });
    const [rows] = await db.execute(`SELECT u.id,u.username,u.display_name AS displayName,u.password_hash,
      im.role,i.id AS instanceId,i.instance_key AS instanceKey,i.name AS instanceName
      FROM users u JOIN instance_members im ON im.user_id=u.id
      JOIN instances i ON i.id=im.instance_id AND i.instance_key='DEFAULT' AND i.active=TRUE
      WHERE u.username=? AND u.active=TRUE`, [username]);
    const user = rows[0];
    if (!user || !await verifyPassword(user.password_hash, password)) {
      const current = limit?.until > now ? limit : { count: 0, until: now + 15 * 60 * 1000 };
      failures.set(rateKey, { ...current, count: current.count + 1 });
      throw Object.assign(new Error('Invalid username or password.'), { statusCode: 401 });
    }
    failures.delete(rateKey);
    const raw = token(), csrf = token(), hours = config.sessionHours;
    await db.execute('DELETE FROM sessions WHERE expires_at <= UTC_TIMESTAMP(6)');
    await db.execute('INSERT INTO sessions (token_hash,user_id,active_instance_id,csrf_token,expires_at) VALUES (?,?,?,?,DATE_ADD(UTC_TIMESTAMP(6), INTERVAL ? HOUR))', [digest(raw), user.id, user.instanceId, csrf, hours]);
    reply.setCookie(COOKIE, raw, { path: '/', httpOnly: true, sameSite: 'strict', secure: config.cookieSecure, maxAge: hours * 3600 });
    return { id:user.id,username:user.username,displayName:user.displayName,role:user.role,csrfToken:csrf,instanceId:user.instanceId,instanceKey:user.instanceKey,instanceName:user.instanceName,instances:await instanceList(user.id) };
  }

  async function switchInstance(request, instanceId) {
    const raw = request.cookies[COOKIE];
    if (!raw) throw Object.assign(new Error('Sign in required.'), { statusCode:401 });
    const [memberships] = await db.execute(`SELECT i.id FROM instance_members im JOIN instances i ON i.id=im.instance_id
      WHERE im.user_id=? AND im.instance_id=? AND i.active=TRUE`, [request.user.id, instanceId]);
    if (!memberships[0]) throw Object.assign(new Error('You do not have access to that instance.'), { statusCode:403 });
    await db.execute('UPDATE sessions SET active_instance_id=? WHERE token_hash=? AND user_id=?', [instanceId,digest(raw),request.user.id]);
    const updated = await session(request);
    if (!updated) throw Object.assign(new Error('Could not switch instance.'), { statusCode:409 });
    return updated;
  }

  async function logout(request, reply) {
    const raw = request.cookies[COOKIE];
    if (raw) await db.execute('DELETE FROM sessions WHERE token_hash=?', [digest(raw)]);
    reply.clearCookie(COOKIE, { path: '/' });
  }

  async function requireUser(request) {
    request.user = await session(request);
    if (!request.user) throw Object.assign(new Error('Sign in required.'), { statusCode: 401 });
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && request.headers['x-csrf-token'] !== request.user.csrfToken) throw Object.assign(new Error('Invalid CSRF token.'), { statusCode: 403 });
  }

  async function requireAdmin(request) {
    await requireUser(request);
    if (request.user.role !== 'admin') throw Object.assign(new Error('Administrator access required.'), { statusCode: 403 });
  }

  return { session, login, logout, switchInstance, requireUser, requireAdmin };
}

