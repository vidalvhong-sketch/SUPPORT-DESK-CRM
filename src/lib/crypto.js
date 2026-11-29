import crypto from 'node:crypto';

function defaultKey() {
  return Buffer.from(process.env.SECRET_KEY || '', 'base64');
}
function checkKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('SECRET_KEY must be 32 bytes base64');
  return key;
}

export function encrypt(plain, key = defaultKey()) {
  checkKey(key);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}

export function decrypt(token, key = defaultKey()) {
  checkKey(key);
  const [v, iv, tag, ct] = String(token).split(':');
  if (v !== 'v1' || !iv || !tag || ct === undefined) throw new Error('bad ciphertext');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64')), decipher.final()]).toString('utf8');
}
