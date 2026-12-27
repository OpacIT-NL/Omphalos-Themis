import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const PASSWORD_BYTES = 64;

export function normalizeUsername(value) {
  const username = String(value || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_.-]{2,63}$/.test(username)) throw Object.assign(new Error('Use 3–64 letters, numbers, dots, underscores or hyphens.'), { statusCode: 400 });
  return username;
}

export function validatePassword(value) {
  if (typeof value !== 'string' || [...value].length < 12 || Buffer.byteLength(value) > 1024) throw Object.assign(new Error('Use a password of at least 12 characters and at most 1,024 bytes.'), { statusCode: 400 });
}

export async function hashPassword(password) {
  validatePassword(password);
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, PASSWORD_BYTES, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$32768$8$1$${salt.toString('base64')}$${Buffer.from(hash).toString('base64')}`;
}

export async function verifyPassword(encoded, password) {
  try {
    const [name, n, r, p, salt64, expected64] = encoded.split('$');
    if (name !== 'scrypt') return false;
    const expected = Buffer.from(expected64, 'base64');
    const actual = await scrypt(password, Buffer.from(salt64, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 });
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export const token = () => crypto.randomBytes(32).toString('base64url');
export const digest = value => crypto.createHash('sha256').update(value).digest('hex');

export function encryptSecret(key, accountId, field, plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`domino/mail-account/${accountId}/${field}/v1`));
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

export function decryptSecret(key, accountId, field, packed64) {
  const packed = Buffer.from(packed64, 'base64');
  if (packed.length < 29) throw new Error('Invalid encrypted secret');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, packed.subarray(0, 12));
  decipher.setAAD(Buffer.from(`domino/mail-account/${accountId}/${field}/v1`));
  decipher.setAuthTag(packed.subarray(12, 28));
  return Buffer.concat([decipher.update(packed.subarray(28)), decipher.final()]).toString('utf8');
}

