import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual, createHmac } from 'node:crypto';
export function sha256(value: string) { return createHash('sha256').update(value).digest('hex'); }
function key() {
  const raw = process.env.ENCRYPTION_KEY;
  if (!raw || !/^[a-fA-F0-9]{64}$/.test(raw)) throw new Error('ENCRYPTION_KEY must be 32 bytes as 64 hex chars');
  return Buffer.from(raw, 'hex');
}
export function encrypt(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',key(),iv);
  const ciphertext = Buffer.concat([cipher.update(value,'utf8'), cipher.final()]);
  return ['v1',iv.toString('hex'),cipher.getAuthTag().toString('hex'),ciphertext.toString('hex')].join(':');
}
export function decrypt(value: string) {
  const [version,iv,tag,ciphertext] = value.split(':');
  if (version !== 'v1' || !iv || !tag || !ciphertext) throw new Error('Invalid encrypted token');
  const decipher = createDecipheriv('aes-256-gcm',key(),Buffer.from(iv,'hex'));
  decipher.setAuthTag(Buffer.from(tag,'hex'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext,'hex')),decipher.final()]).toString('utf8');
}
export function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `scrypt:${salt.toString('hex')}:${scryptSync(password,salt,64).toString('hex')}`;
}
export function checkPassword(password: string, stored: string) {
  const [algo,salt,hash] = stored.split(':');
  if (algo !== 'scrypt' || !salt || !hash) return false;
  const actual = scryptSync(password,Buffer.from(salt,'hex'),64);
  const expected = Buffer.from(hash,'hex');
  return actual.length === expected.length && timingSafeEqual(actual,expected);
}
export function signPublicAsset(id: string, expires: number) {
  return createHmac('sha256',key()).update(`${id}:${expires}`).digest('hex');
}
export function safeCompareHex(a: string, b: string) {
  if (!/^[a-f0-9]+$/i.test(a) || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
}
