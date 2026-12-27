import { digest, token, verifyPassword } from './security.js';

const COOKIE = 'domino_session';

export function authService(db, config) {
  async function session(request) {
    const raw = request.cookies[COOKIE];
    if (!raw) return null;
    const [rows] = await db.execute(
      `SELECT u.id, u.username, u.display_name AS displayName, u.role, s.csrf_token AS csrfToken
       FROM sessions s JOIN users u ON u.id=s.user_id
       WHERE s.token_hash=? AND s.expires_at > UTC_TIMESTAMP(6) AND u.active=TRUE`,
      [digest(raw)]
    );
    return rows[0] || null;
  }

  const failures = new Map();
  async function login(username, password, reply, rateKey = username) {
    const now = Date.now(), limit = failures.get(rateKey);
    if (limit?.until > now && limit.count >= 8) throw Object.assign(new Error('Too many sign-in attempts. Try again later.'), { statusCode: 429 });
    const [rows] = await db.execute('SELECT id, username, display_name AS displayName, role, password_hash FROM users WHERE username=? AND active=TRUE', [username]);
    const user = rows[0];
    if (!user || !await verifyPassword(user.password_hash, password)) {
      const current = limit?.until > now ? limit : { count: 0, until: now + 15 * 60 * 1000 };
      failures.set(rateKey, { ...current, count: current.count + 1 });
      throw Object.assign(new Error('Invalid username or password.'), { statusCode: 401 });
    }
    failures.delete(rateKey);
    const raw = token(), csrf = token(), hours = config.sessionHours;
    await db.execute('DELETE FROM sessions WHERE expires_at <= UTC_TIMESTAMP(6)');
    await db.execute('INSERT INTO sessions (token_hash,user_id,csrf_token,expires_at) VALUES (?,?,?,DATE_ADD(UTC_TIMESTAMP(6), INTERVAL ? HOUR))', [digest(raw), user.id, csrf, hours]);
    reply.setCookie(COOKIE, raw, { path: '/', httpOnly: true, sameSite: 'strict', secure: config.cookieSecure, maxAge: hours * 3600 });
    return { id: user.id, username: user.username, displayName: user.displayName, role: user.role, csrfToken: csrf };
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

  return { session, login, logout, requireUser, requireAdmin };
}

